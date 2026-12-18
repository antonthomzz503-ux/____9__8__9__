export const CONFIG = {
    base_url: "https://m-intldrive.ucweb.com",
    timeout: 30000,
    retry: 3,
    endpoint: {
        detail_v1: "1/clouddrive/share/sharepage/detail",
        detail_v2: "1/clouddrive/share/sharepage/v2/detail",
        preview: "1/clouddrive/share/sharepage/video_preview",
        // download endpoint
        save: "1/clouddrive/share/sharepage/save",
        task: "1/clouddrive/task",
        sort: "1/clouddrive/file/sort",
        dele: "1/clouddrive/file/delete",
        play: "1/clouddrive/file/v2/play"
    },
    preview_params: {
        pr: "UCBrowser",
        fr: "h5"
    },
    download_params: {
        fve: "1.8.8",
        pr: "UCBrowser",
        fr: "pc",
        sys: "darwin"
    },
    headers: {
        accept: "application/json, text/plain, */*",
        "accept-language": "id,en-US;q=0.9,en;q=0.8",
        origin: "https://drive.ucweb.com",
        referer: "https://drive.ucweb.com/",
        "user-agent":
            "Mozilla/5.0 (X11; Linux x86_64) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/157.0.0.0 Safari/537.36"
    }
};