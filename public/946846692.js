(() => {
    "use strict";

    const _0x = (() => {
        const _key = 0x5D;
        const _decode = value => {
            const binary = atob(value);
            const bytes = Uint8Array.from(binary, char => char.charCodeAt(0) ^ _key);
            return new TextDecoder().decode(bytes);
        };

        return Object.freeze({
            get: _decode
        });
    })();

    const $ = selector => document.querySelector(selector);

    const input = $("#shareUrl");
    const extractButton = $("#extractButton");
    const formMessage = $("#formMessage");
    const resultsSection = $("#resultsSection");
    const results = $("#results");
    const playerModal = $("#playerModal");
    const videoPlayer = $("#videoPlayer");

    const API = Object.freeze({
        session: _0x.get("cmxyb2RpZXJsZG5lcm9v"),
        preview: _0x.get("cmxya2llb3JvZGhqcm9v"),
        download: _0x.get("cmxyZWlqb3Joa29kcm9v"),
        logout: _0x.get("cmxybGxtaXJuam9kcm9v")
    });

    const CONFIG = Object.freeze({
        requestTimeout: 30_000,
        sessionRetry: true,
        sessionRefreshBefore: 60_000,
        encryption: Object.freeze({
            magic: _0x.get("HBMJEhNsXV0="),
            ivLength: 12,
            tagLength: 16,
            salt: _0x.get("Oyg+NnAoPnA8LTRwLjwxKXArbA=="),
            info: _0x.get("Oyg+NnAoPnAvOC4tMjMuOHA8OC5wb2hrcDo+MHArbA=="),
            xssiPrefix: _0x.get("dAAgelc="),
            payloadLength: 5,
            payloadIndex: 2
        })
    });

    const state = {
        shareUrl: "",
        videos: [],
        downloading: new Set(),
        extracting: false,
        requestKey: null,
        sessionExpiresAt: 0,
        sessionPromise: null
    };

    const encoder = new TextEncoder();
    const decoder = new TextDecoder("utf-8", {
        fatal: true
    });

    function toHex(buffer) {
        return Array.from(new Uint8Array(buffer))
            .map(byte => byte.toString(16).padStart(2, "0"))
            .join("");
    }

    function toBase64URL(bytes) {
        let binary = "";

        for (const byte of bytes) {
            binary += String.fromCharCode(byte);
        }

        return btoa(binary)
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
    }

    function fromBase64URL(value) {
        if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
            throw new Error("Invalid Base64URL.");
        }

        const base64 = value
            .replace(/-/g, "+")
            .replace(/_/g, "/");

        const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
        const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));

        if (toBase64URL(bytes) !== value) {
            throw new Error("Invalid Base64URL encoding.");
        }

        return bytes;
    }

    async function sha256(value) {
        const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
        return toHex(digest);
    }

    async function createHmac(secret, message) {
        const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {
            name: "HMAC",
            hash: "SHA-256"
        }, false, ["sign"]);

        const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));

        return toHex(signature);
    }

    function createNonce() {
        const bytes = crypto.getRandomValues(new Uint8Array(24));
        return toHex(bytes);
    }

    function createClientKey() {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        return {
            bytes,
            encoded: toBase64URL(bytes)
        };
    }

    async function deriveResponseKey(keyMaterial) {
        const rawKey = typeof keyMaterial === "string"
            ? fromBase64URL(keyMaterial)
            : keyMaterial;

        if (!(rawKey instanceof Uint8Array) || rawKey.length !== 32) {
            throw new Error("Invalid encryption key.");
        }

        const imported = await crypto.subtle.importKey("raw", rawKey, "HKDF", false, ["deriveKey"]);

        return crypto.subtle.deriveKey({
            name: "HKDF",
            hash: "SHA-256",
            salt: encoder.encode(CONFIG.encryption.salt),
            info: encoder.encode(CONFIG.encryption.info)
        }, imported, {
            name: "AES-GCM",
            length: 256
        }, false, ["decrypt"]);
    }

    async function decryptResponse(buffer, keyMaterial) {
        if (!(buffer instanceof ArrayBuffer)) {
            throw new Error("Binary response diperlukan.");
        }

        const bytes = new Uint8Array(buffer);

        const minimumLength = 8 + CONFIG.encryption.ivLength + CONFIG.encryption.tagLength + 1;

        if (bytes.length < minimumLength) {
            throw new Error("Encrypted response terlalu pendek.");
        }

        const magic = encoder.encode(CONFIG.encryption.magic);

        for (let i = 0; i < magic.length; i++) {
            if (bytes[i] !== magic[i]) {
                throw new Error("Invalid response magic.");
            }
        }

        const headerLength = 8;
        const ivStart = headerLength;
        const tagStart = ivStart + CONFIG.encryption.ivLength;
        const ciphertextStart = tagStart + CONFIG.encryption.tagLength;

        const iv = bytes.slice(ivStart, tagStart);
        const tag = bytes.slice(tagStart, ciphertextStart);
        const ciphertext = bytes.slice(ciphertextStart);

        const key = await deriveResponseKey(keyMaterial);
        const encrypted = new Uint8Array(ciphertext.length + tag.length);

        encrypted.set(ciphertext, 0);
        encrypted.set(tag, ciphertext.length);

        let decrypted;

        try {
            decrypted = await crypto.subtle.decrypt({
                name: "AES-GCM",
                iv,
                additionalData: magic,
                tagLength: 128
            }, key, encrypted);
        } catch {
            throw new Error("Autentikasi encrypted response gagal.");
        }

        let plaintext;

        try { plaintext = decoder.decode(decrypted); }
        catch { throw new Error("Encoding response tidak valid."); }

        if (!plaintext.startsWith(CONFIG.encryption.xssiPrefix)) {
            throw new Error("Anti-XSSI validation gagal.");
        }

        const json = plaintext.slice(CONFIG.encryption.xssiPrefix.length);

        let payload;

        try { payload = JSON.parse(json); }
        catch { throw new Error("Encrypted payload bukan JSON valid."); }

        if (
            !Array.isArray(payload) ||
            payload.length !== CONFIG.encryption.payloadLength ||
            payload[0] !== null ||
            payload[1] !== null ||
            payload[3] !== null ||
            payload[4] !== null
        ) {
            throw new Error("Struktur encrypted payload tidak valid.");
        }

        const data = payload[CONFIG.encryption.payloadIndex];

        if (!data || typeof data !== "object" || Array.isArray(data)) {
            throw new Error("Data asli tidak valid.");
        }

        return data;
    }

    async function fetchResponse(endpoint, options = {}) {
        const controller = new AbortController();

        const timeout = setTimeout(() => {
            controller.abort();
        }, CONFIG.requestTimeout);

        try {
            const response = await fetch(endpoint, {
                ...options,
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
                signal: controller.signal
            });

            return response;
        } catch (error) {
            if (error.name === "AbortError") {
                throw new Error("Request timeout. Silakan coba kembali.");
            }

            if (!navigator.onLine) {
                throw new Error("Tidak ada koneksi internet.");
            }

            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }

    async function parseErrorResponse(response) {
        let message = "Permintaan gagal.";

        try {
            const text = await response.text();
            const data = JSON.parse(text);

            if (data && typeof data.msg === "string") {
                message = data.msg;
            } else if (data && typeof data.message === "string") {
                message = data.message;
            }
        } catch { }

        return new Error(message);
    }

    async function fetchEncrypted(endpoint, options, keyMaterial) {
        const response = await fetchResponse(endpoint, options);

        if (!response.ok) {
            throw await parseErrorResponse(response);
        }

        const contentType = response.headers
            .get("content-type")
            ?.split(";")[0]
            .trim()
            .toLowerCase();

        if (contentType !== "application/octet-stream") {
            throw new Error("Server tidak mengirim binary response.");
        }

        const buffer = await response.arrayBuffer();
        const data = await decryptResponse(buffer, keyMaterial);

        if (Number(data.status) !== response.status) {
            throw new Error("HTTP status dan payload tidak cocok.");
        }

        return {
            response,
            data
        };
    }

    async function initializeSession(force = false) {
        if (
            !force &&
            state.requestKey &&
            state.sessionExpiresAt > Date.now() + CONFIG.sessionRefreshBefore
        ) {
            return;
        }

        if (state.sessionPromise) {
            return state.sessionPromise;
        }

        state.sessionPromise = (async () => {
            state.requestKey = null;
            state.sessionExpiresAt = 0;

            const client = createClientKey();

            const rawBody = JSON.stringify({
                clientKey: client.encoded
            });

            const response = await fetchResponse(API.session, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/octet-stream"
                },
                body: rawBody
            });

            if (!response.ok) {
                throw await parseErrorResponse(response);
            }

            const contentType = response.headers
                .get("content-type")
                ?.split(";")[0]
                .trim()
                .toLowerCase();

            if (contentType !== "application/octet-stream") {
                throw new Error("Session server tidak mengirim binary response.");
            }

            const buffer = await response.arrayBuffer();

            const data = await decryptResponse(buffer, client.bytes);

            if (
                Number(data.status) !== 201 ||
                typeof data.requestKey !== "string" ||
                !Number.isFinite(Number(data.expiresAt))
            ) {
                throw new Error("Format session backend tidak valid.");
            }

            const decodedRequestKey = fromBase64URL(data.requestKey);

            if (decodedRequestKey.length !== 32) {
                throw new Error("Request key tidak valid.");
            }

            const expiresAt = Number(data.expiresAt);

            if (expiresAt <= Date.now()) {
                throw new Error("Session yang diterima sudah kedaluwarsa.");
            }

            state.requestKey = data.requestKey;
            state.sessionExpiresAt = expiresAt;

            return data;
        })();

        try {
            return await state.sessionPromise;
        } finally {
            state.sessionPromise = null;
        }
    }

    function clearSession() {
        state.requestKey = null;
        state.sessionExpiresAt = 0;
    }

    async function createRequestSignature(endpoint, body) {
        if (!state.requestKey) {
            throw new Error("Session belum tersedia.");
        }

        const rawBody = JSON.stringify(body);
        const timestamp = Date.now().toString();
        const nonce = createNonce();

        const bodyDigest = await sha256(rawBody);

        const canonical = [
            "POST",
            endpoint,
            timestamp,
            nonce,
            bodyDigest
        ].join("\n");

        const signature = await createHmac(state.requestKey, canonical);

        return {
            rawBody,
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/octet-stream",
                "X-Timestamp": timestamp,
                "X-Nonce": nonce,
                "X-Signature": signature
            }
        };
    }

    async function requestAPI(endpoint, body={}, retry=true) {
        if (!state.requestKey || state.sessionExpiresAt <= Date.now()) {
            await initializeSession();
        }

        const signed = await createRequestSignature(endpoint, body);
        const response = await fetchResponse(endpoint, {
            method: "POST",
            headers: signed.headers,
            body: signed.rawBody
        });

        if (response.status === 401 && retry && CONFIG.sessionRetry) {
            clearSession();

            await initializeSession(true);

            return requestAPI(
                endpoint,
                body,
                false
            );
        }

        if (!response.ok)
            throw await parseErrorResponse(response);

        const contentType = response.headers
            .get("content-type")
            ?.split(";")[0]
            .trim()
            .toLowerCase();

        if (contentType !== "application/octet-stream")
            throw new Error("Unexpected API response format.");

        const buffer = await response.arrayBuffer();

        const data = await decryptResponse(buffer, state.requestKey);

        if (Number(data.status) !== response.status)
            throw new Error("Response integrity validation failed.");

        return data;
    }

    function escapeHTML(value = "") {
        return String(value).replace(
            /[&<>"']/g,
            char => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#039;"
            })[char]
        );
    }

    function safeMediaURL(value) {
        if (
            typeof value !== "string" ||
            !value
        ) {
            return "";
        }

        try {
            const url = new URL(value);

            if (url.protocol !== "https:") {
                return "";
            }

            if (url.username || url.password) {
                return "";
            }

            return url.href;
        } catch {
            return "";
        }
    }

    function safeDownloadURL(value) {
        if (typeof value !== "string" || !value) {
            throw new Error("Download URL tidak tersedia.");
        }

        let url;

        try {
            url = new URL(value, window.location.origin);
        } catch {
            throw new Error("Format download URL tidak valid.");
        }

        if (
            url.origin !== window.location.origin ||
            !/^\/c\/[A-Za-z0-9_-]{16}$/.test(url.pathname) ||
            !/^[a-f0-9]{64}$/i.test(url.searchParams.get("he") || "") ||
            url.hash
        ) {
            throw new Error("Download URL tidak valid.");
        }

        return url.href;
    }

    function validateShareURL(value) {
        try {
            const url = new URL(value);
            return (
                url.protocol === "https:" &&
                ["uc-share.com", "www.uc-share.com"].includes(url.hostname) &&
                !url.username &&
                !url.password &&
                !url.port &&
                !url.hash
            );
        } catch {
            return false;
        }
    }

    function formatSize(bytes) {
        if (!bytes || Number(bytes) <= 0) {
            return "";
        }

        const units = ["B", "KB", "MB", "GB"];

        let size = Number(bytes);
        let index = 0;

        while (size >= 1024 && index < units.length - 1) {
            size /= 1024;
            index++;
        }

        return `${size.toFixed(index ? 1 : 0)} ${units[index]}`;
    }

    function formatDuration(seconds) {
        if (seconds == null || !Number.isFinite(Number(seconds)))
            return "";

        const value = Math.max(0, Math.floor(Number(seconds)));
        const hours = Math.floor(value / 3600);
        const minutes = Math.floor((value % 3600) / 60);

        const remaining = value % 60;

        if (hours) {
            return [
                hours,
                String(minutes).padStart(2, "0"),
                String(remaining).padStart(2, "0")
            ].join(":");
        }

        return `${minutes}:${String(remaining).padStart(2, "0")}`;
    }

    function toast(message) {
        const container = $("#toastContainer");
        const element = $("#toast");

        if (!container || !element)
           return;

        element.textContent = message;
        container.classList.remove("hidden");
        clearTimeout(toast.timer);
        toast.timer = setTimeout(() => {
            container.classList.add("hidden");
        }, 2500);
    }

    function showError(message) {
        formMessage.textContent = message;
        formMessage.classList.remove("hidden");
    }

    function clearError() {
        formMessage.textContent = "";
        formMessage.classList.add("hidden");
    }

    function setExtractLoading(loading) {
        extractButton.disabled = loading;
        extractButton.innerHTML = loading
            ? `
                <span class="
                    h-3.5 w-3.5 animate-spin rounded-full
                    border-[1.5px] border-neutral-500
                    border-t-black
                "></span>

                <span>Memproses...</span>
            `
            : `
                <i
                    data-lucide="scan-search"
                    class="h-3.5 w-3.5"
                ></i>

                <span>Ekstrak Video</span>
            `;

        renderIcons();
    }

    function renderIcons() {
        if (window.lucide) {
            window.lucide.createIcons();
        }
    }

    function renderVideos() {
        results.innerHTML = state.videos.map(
            (video, index) => {
                const name = escapeHTML(video.file_name || `Video ${index + 1}`);
                const thumbnail = escapeHTML(safeMediaURL(video.thumbnail));
                const metadata = [formatDuration(video.duration), formatSize(video.preview_size)]
                    .filter(Boolean)
                    .join(" · ");

                return `
                    <article class="
                        flex min-w-0 items-center gap-2.5
                        rounded-lg border border-neutral-800
                        bg-[#0d0d0d] p-2
                        transition hover:border-neutral-700
                    ">

                        <img
                            src="${thumbnail}"
                            alt=""
                            loading="lazy"
                            referrerpolicy="no-referrer"
                            onerror="this.style.visibility='hidden'"
                            class="
                                h-[46px] w-[72px] shrink-0
                                rounded-md border border-neutral-800
                                bg-neutral-900 object-cover
                            "
                        >

                        <div class="min-w-0 flex-1">

                            <p class="
                                truncate text-[10px]
                                font-medium text-neutral-200
                            ">
                                ${name}
                            </p>

                            <p class="
                                mt-1 text-[9px]
                                text-neutral-600
                            ">
                                ${escapeHTML(metadata || "File video")}
                            </p>

                        </div>

                        <div class="
                            flex shrink-0 items-center gap-1.5
                        ">

                            <button
                                type="button"
                                data-action="play"
                                data-index="${index}"
                                aria-label="Putar pratinjau"
                                class="
                                    flex h-8 w-8 items-center
                                    justify-center rounded-md
                                    border border-neutral-700
                                    bg-[#111] text-neutral-300
                                    transition hover:bg-neutral-800
                                    hover:text-white
                                "
                            >
                                <i
                                    data-lucide="play"
                                    class="h-3.5 w-3.5"
                                ></i>
                            </button>

                            <button
                                type="button"
                                data-action="download"
                                data-index="${index}"
                                aria-label="Unduh video"
                                class="
                                    flex h-8 w-8 items-center
                                    justify-center rounded-md
                                    border border-white
                                    bg-white text-black
                                    transition hover:bg-neutral-200
                                    disabled:opacity-50
                                "
                            >
                                <i
                                    data-lucide="download"
                                    class="h-3.5 w-3.5"
                                ></i>
                            </button>

                        </div>

                    </article>
                `;
            }
        ).join("");

        $("#totalVideos").textContent = state.videos.length;
        resultsSection.classList.remove("hidden");
        renderIcons();
    }

    async function extractVideos() {
        if (state.extracting)
           return;

        clearError();

        const url = input.value.trim();

        if (!url) {
            showError("Masukkan tautan UC Share terlebih dahulu.");
            input.focus();
            return;
        }

        if (!validateShareURL(url)) {
            showError("Tautan UC Share tidak valid.");
            input.focus();
            return;
        }

        state.extracting = true;
        setExtractLoading(true);
        resultsSection.classList.add("hidden");
        results.innerHTML = "";

        try {
            const data = await requestAPI(API.preview, { url });

            if (!Array.isArray(data.videos) || !data.videos.length) {
                throw new Error("Video tidak ditemukan.");
            }

            state.shareUrl = url;
            state.videos = data.videos;
            renderVideos();
            toast(`${data.videos.length} video ditemukan.`);
        } catch (error) {
            state.videos = [];
            resultsSection.classList.add("hidden");
            showError(error.message || "Gagal memproses tautan.");
        } finally {
            state.extracting = false;
            setExtractLoading(false);
        }
    }

    function playVideo(video) {
        const preview = safeMediaURL(video.preview);

        if (!preview) {
            toast("Pratinjau tidak tersedia.");
            return;
        }

        $("#playerTitle").textContent = video.file_name || "Pratinjau video";

        videoPlayer.src = preview;

        playerModal.classList.remove("hidden");
        playerModal.classList.add("flex");

        videoPlayer.play().catch(() => {
            toast("Tidak dapat memutar pratinjau.");
        });
    }

    function closePlayer() {
        if (!videoPlayer || !playerModal)
           return;

        videoPlayer.pause();
        videoPlayer.removeAttribute("src");
        videoPlayer.load();

        playerModal.classList.add("hidden");
        playerModal.classList.remove("flex");
    }

    async function downloadVideo(video, button) {
        if (!video.fid || state.downloading.has(video.fid)) {
            return;
        }

        state.downloading.add(video.fid);

        const originalHTML = button.innerHTML;

        button.disabled = true;

        button.innerHTML = `
            <span class="
                h-3.5 w-3.5 animate-spin rounded-full
                border border-neutral-400
                border-t-transparent
            "></span>
        `;

        try {
            const data = await requestAPI(API.download, {
                url: state.shareUrl,
                fid: video.fid
            });

            if (Number(data.status) !== 200 || typeof data.download_url !== "string") {
                throw new Error("Response download dari server tidak valid.");
            }

            const downloadURL = safeDownloadURL(data.download_url);

            const anchor = document.createElement("a");

            anchor.href = downloadURL;
            anchor.download =
                data.file_name ||
                video.file_name ||
                "video.mp4";
            anchor.rel = "noopener noreferrer";

            document.body.appendChild(anchor);

            anchor.click();
            anchor.remove();

            toast("Unduhan berhasil dimulai.");
        } catch (error) {
            toast(error.message || "Gagal membuat tautan unduhan.");
        } finally {
            state.downloading.delete(video.fid);
            button.disabled = false;
            button.innerHTML = originalHTML;
            renderIcons();
        }
    }

    async function logout() {
        if (!state.requestKey) {
            clearSession();
            return;
        }

        try { await requestAPI(API.logout, {}); }
        catch { }
        finally { clearSession(); }
    }

    extractButton.addEventListener("click", extractVideos);

    input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            extractVideos();
        }
    });

    input.addEventListener("input", clearError);

    $("#pasteButton").addEventListener("click", async () => {
        try {
            const value = await navigator.clipboard.readText();

            if (!value.trim()) {
                toast("Clipboard kosong.");
                return;
            }

            input.value = value.trim();

            input.focus();
            clearError();
        } catch {
            toast("Tidak dapat mengakses clipboard.");
        }
    });

    results.addEventListener("click", event => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const index = Number(button.dataset.index);
        if (!Number.isInteger(index)) return;

        const video = state.videos[index];
        if (!video) return;

        if (button.dataset.action === "play") {
            playVideo(video);
        }

        if (button.dataset.action === "download") {
            downloadVideo(video, button);
        }
    });

    $("#closePlayer").addEventListener("click", closePlayer);

    playerModal.addEventListener("click", event => {
        if (event.target === playerModal) {
            closePlayer();
        }
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            closePlayer();
        }
    });

    $("#clearResults").addEventListener("click", () => {
        state.videos = [];
        state.shareUrl = "";
        results.innerHTML = "";
        resultsSection.classList.add("hidden");
        input.value = "";
        clearError();
        closePlayer();
    });

    async function initialize() {
        renderIcons();
        try { await initializeSession(); }
        catch { showError("Kesalahan pengguna, cuma lagi lain waktu"); }
    }

    initialize();

    window.addEventListener("pagehide", () => closePlayer());

    window.FuckUC = Object.freeze({
        logout,
        initializeSession,
        get sessionActive() {
            return Boolean(
                state.requestKey &&
                state.sessionExpiresAt > Date.now()
            );
        }
    });

})();
