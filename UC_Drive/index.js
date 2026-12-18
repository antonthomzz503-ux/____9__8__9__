import "@antonthomzz/travex";

import got from "got";
import { randomUUID } from "node:crypto";

import { CONFIG } from "./config.js";

class UC_Drive {
    constructor({
        input,
        cookies={},
        email=null,
        password=null
    }={}) {
        this.input = input;

        this.email = email;
        this.password = password;

        // Prioritaskan cookie input jika tersedia.
        this.cookie = Object.entries(cookies)
            .filter(([key, value]) => key && value)
            .map(([key, value]) => `${key}=${value}`)
            .join("; ");

        // Cookie tersedia = tidak perlu login.
        this.authenticated = Boolean(this.cookie);

        // Wajib memilih salah satu metode autentikasi.
        if (!this.cookie && (!this.email || !this.password))
            throw new Error("Pilih salah satu metode autentikasi: cookies atau email dan password.");

        this.client = got.extend({
            prefixUrl: CONFIG.base_url,
            headers: CONFIG.headers,
            timeout: { request: CONFIG.timeout },
            retry: { limit: CONFIG.retry },
            throwHttpErrors: false
        });

        this.downloadHeaders = {
            ...(this.cookie && {
                cookie: this.cookie
            }),
            "x-u-req-res-encoding": "no"
        };
    }

    async fetch_detail_video(input=this.input) {
        if (!input)
            throw new Error("Share URL tidak ditemukan.");

        const pwd_id = new URL(input).pathname
            .split("/")
            .filter(Boolean)
            .pop();

        if (!pwd_id)
            throw new Error("Share URL tidak valid.");

        const response = await this.client(CONFIG.endpoint.detail_v2, {
            method: "POST",
            searchParams: CONFIG.preview_params,
            json: {
                pwd_id,
                force: 0,
                page: 1,
                size: 20,
                fetch_banner: 1,
                fetch_share: 1,
                fetch_total: 1,
                banner_platform: "others",
                fetch_error_background: 1,
                web_platform: "ios",
                fetch_follow_status: 1
            }
        }).json();

        const stoken = response.traverse(".stoken");
        const detail_info = response.traverse(".detail_info");

        if (response.code !== 0 || !stoken)
           throw new Error(response.message);

        return {
            pwd_id,
            stoken,
            detail_info,
        };
    }

    async fetch_directory({
        pwd_id,
        stoken,
        pdir_fid="0", // 0 adalah nilai untuk root
        initialList=null,
        size=20
    }) {
        const results = Array.isArray(initialList)
            ? [...initialList]
            : [];

        let page = initialList
            ? 2
            : 1;

        if (initialList && initialList.length < size)
           return results;

        while (page <= 1000) {
            const response = await this.client(CONFIG.endpoint.detail_v1, {
                method: "GET",
                searchParams: {
                    ...CONFIG.preview_params,
                    pwd_id,
                    stoken,
                    pdir_fid,
                    force: "0",
                    __t: Date.now().toString(),
                    _page: String(page),
                    _size: String(size),
                    _fetch_banner: "0",
                    _fetch_share: "0",
                    _fetch_total: "1",
                    _sort: "file_type:asc,updated_at:desc"
                }
            }).json();

            const list =
                response?.list ??
                response?.data?.list ??
                response?.data?.detail_info?.list ??
                response?.data?.detail_info;

            if (!Array.isArray(list) || !list.length)
               break;

            results.push(...list);

            if (list.length < size)
               break;

            page++;
        }

        return results;
    }

    // Untuk mengambil data preview
    // kamu gaperlu cookie untuk request
    async preview_all(input=this.input) {
        const { pwd_id, stoken, detail_info } = await this.fetch_detail_video(input);

        if (!Array.isArray(detail_info?.list))
            throw new Error("Metadata tidak ditemukan.");

        const videos = [];
        const visited = new Set();
        const seen = new Set();

        const process = async (list) => {
            for (const item of list) {
                if (item.dir === true) {
                    if (!item.fid || visited.has(item.fid))
                       continue;

                    visited.add(item.fid);

                    try {
                        const children = await this.fetch_directory({
                            pwd_id,
                            stoken,
                            pdir_fid: item.fid
                        });

                        await process(children);
                    } catch (e) {
                        console.error(`[FOLDER ERROR] ${item.file_name || item.fid}:`, e.message);
                    }

                    continue;
                }

                if (item.file !== true)
                   continue;

                if (item.obj_category !== "video")
                   continue;

                if (!item.format_type?.startsWith("video/"))
                   continue;

                if (item.category !== 1 && item.file_type !== 1)
                   continue;

                if (!item.fid || seen.has(item.fid))
                   continue;

                seen.add(item.fid);

                try {
                    const response = await this.client(CONFIG.endpoint.preview, {
                        method: "GET",
                        searchParams: {
                            ...CONFIG.preview_params,
                            fid: item.fid,
                            stoken,
                            pwd_id,
                            __t: Date.now().toString(),
                            fid_token: item.share_fid_token
                        },
                        headers: { "x-clouddrive-st": "" }
                    }).json();

                    const video = response?.data;

                    videos.push({
                        file_name: item.file_name,
                        fid: item.fid,
                        duration: video?.duration,
                        thumbnail: video?.preview_url,
                        preview: video?.play_info?.url,
                        preview_size: video?.play_info?.size
                    });
                } catch (e) {
                    console.error(`[VIDEO ERROR] ${item.file_name || item.fid}:`, e.message);
                }
            }
        };

        const root = await this.fetch_directory({
            pwd_id,
            stoken,
            pdir_fid: "0",
            initialList: detail_info.list
        });

        await process(root);

        return {
            status: 200,
            total_videos: videos.length,
            videos
        };
    }

    // function download untuk mencari metadata video asli
    // membutuhkan cookie __pus dan __puus untuk mengambil metadata asli
    // kamu akan mendapatkan durasi lengkap nya disini
    // TODO: Buat function ini mendukung kualitas 2-4K
    async download({
        input=this.input,
        fid,
    }={}) {
        try {
            if (!this.authenticated)
               throw new Error("UC Drive belum terautentikasi.");

            if (!fid)
               throw new Error("-1 FID");

            const { pwd_id, stoken, detail_info } = await this.fetch_detail_video(input);

            if (!Array.isArray(detail_info?.list))
                throw new Error("Metadata kosong :(");

            let video = null;
            const visited = new Set();

            const findVideo = async (list) => {
                for (const item of list) {
                    if (item.fid === fid && item.file === true) {
                        video = item;
                        return true;
                    }

                    if (item.dir !== true || !item.fid || visited.has(item.fid))
                        continue;

                    visited.add(item.fid);

                    const children = await this.fetch_directory({
                        pwd_id,
                        stoken,
                        pdir_fid: item.fid
                    });

                    if (await findVideo(children))
                       return true;
                }

                return false;
            };

            const root = await this.fetch_directory({
                pwd_id,
                stoken,
                pdir_fid: "0",
                initialList: detail_info.list
            });

            await findVideo(root);

            if (!video)
                throw new Error(`Video dengan fid ${fid} tidak ditemukan.`);

            if (!video.share_fid_token)
                throw new Error("Share fid token video tidak ditemukan.");

            // simpan video yang ingin di unduh
            const save = await this.client(CONFIG.endpoint.save, {
                method: "POST",
                searchParams: CONFIG.download_params,
                headers: {
                    ...this.downloadHeaders,
                    "Content-Type": "text/plain"
                },
                body: JSON.stringify({
                    stoken,
                    pwd_id,
                    fid_list: [video.fid],
                    fid_token_list: [video.share_fid_token],
                    pdir_fid: "0",
                    to_pdir_fid: "0"
                })
            }).json();

            const task_id = save?.data?.task_id;

            if (save.code !== 0 || !task_id) {
                return {
                    status: "save_failed",
                    file_name: video.file_name,
                    fid,
                    response: save
                };
            }

            let task;
            let top_fids;

            // mengambil fid yang berhasil di save
            // kenapa menggunakan 30 percobaan?
            // karna server sedang dalam proses menyimpan data
            // jadi di percobaan ke 1 pasti fid kosong
            for (let i = 0; i < 30; i++) {
                task = await this.client(CONFIG.endpoint.task, {
                    method: "GET",
                    searchParams: {
                        ...CONFIG.download_params,
                        task_id,
                        retry_index: "0"
                    },
                    headers: this.downloadHeaders
                }).json();

                top_fids = task?.data?.save_as?.save_as_top_fids;

                if (Array.isArray(top_fids) && top_fids.length)
                   break;

                if (task.code !== 0) {
                    return {
                        status: "task_failed",
                        file_name: video.file_name,
                        fid,
                        response: task
                    };
                }

                if (i < 29)
                   await new Promise(resolve => setTimeout(resolve, 500));
            }

            if (!Array.isArray(top_fids) || !top_fids.length)
                throw new Error("Task timeout: save_as_top_fids tidak ditemukan.");

            // mengambil metadata asli
            const metadata = await this.client(CONFIG.endpoint.play, {
                method: "POST",
                searchParams: CONFIG.download_params,
                headers: this.downloadHeaders,
                json: {
                    fid: top_fids[0],
                    resolutions: "normal,low,high,super,2k,4k",
                    supports: "fmp4,m3u8"
                }
            }).json();

            return {
                status: 200,
                file_name: video.file_name,
                fid: top_fids[0],
                metadata
            };
        } catch (e) {
            throw new Error(e.message);
        } finally {
            const sort = await this.client(CONFIG.endpoint.sort, {
                method: "GET",
                searchParams: {
                    fve: "1.8.8",
                    pr: "UCBrowser",
                    fr: "pc",
                    sys: "darwin",
                    pdir_fid: "0",
                    _page: "1",
                    _size: "100",
                    _fetch_total: "1",
                    _fetch_sub_dirs: "0",
                    _sort: "updated_at:desc",
                    recent_file_size: "3"
                },
                headers: {
                    ...this.downloadHeaders,
                    "Cache-Control": "no-cache",
                    "Pragma": "no-cache"
                }
            }).json();
            console.log(sort)

            const sort_list = sort?.data?.list ?? sort?.list ?? null;
            const delete_response = await this.client(CONFIG.endpoint.dele, {
                method: "POST",
                searchParams: CONFIG.download_params,
                headers: {
                    ...this.downloadHeaders,
                    "Cache-Control": "no-cache",
                    "Pragma": "no-cache"
                },
                body: JSON.stringify({
                    action_type: 2,
                    filelist: sort_list.map(v => v.fid),
                    exclude_fids: []
                })
            }).json();

            if (delete_response.status === 200 && delete_response.code === 0) {
                console.log("DATA_BERHASIL_DIHAPUS :)");
            }
        }
    }

    async login() {
        if (this.authenticated)
           return this;

        try {
            const response = await got("https://drive.ucweb.com/api/intl/1/account_login", {
                method: "POST",
                searchParams: {
                    ...CONFIG.download_params,
                    client: "uc_desktop"
                },
                headers: {
                    ...CONFIG.headers,
                    "content-type": "application/json",
                    "x-request-id": randomUUID()
                },
                json: {
                    account: this.email,
                    password: this.password
                },
                timeout: { request: CONFIG.timeout },
                retry: { limit: CONFIG.retry },
                throwHttpErrors: false,
                responseType: "json"
            });

            const body = response.body;

            if (body.code === 1010)
                throw new Error("Email atau Password salah!");

            if (body.code !== 0)
                throw new Error(body.msg || "Login UC Drive gagal.");

            const set_cookie = response.headers["set-cookie"] ?? [];

            const cookies = set_cookie
                .map(cookie => cookie.split(";")[0])
                .filter(Boolean);

            const pus = cookies.find(c => c.startsWith("__pus="));

            if (!pus)
               throw new Error("Cookie __pus tidak ditemukan.");

            this.cookie = cookies.join("; ");

            this.downloadHeaders = {
                ...this.downloadHeaders,
                cookie: this.cookie
            };

            this.authenticated = true;

            return this;
        } catch (e) {
            throw e;
        }
    }
}

export default UC_Drive;
