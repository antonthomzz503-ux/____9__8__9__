import express from "express";
import dotenv from "dotenv";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";

import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import UC_Drive from "./UC_Drive/index.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULTS = {
    PORT:3000,

    SESSION_DURATION:12 * 60 * 60 * 1000,
    MAX_CLOCK_SKEW:60_000,
    NONCE_LIFETIME:2 * 60 * 1000,
    MAX_NONCES:2000,
    MAX_SESSIONS:10000,

    MAX_PREVIEW_VIDEOS:100,

    DOWNLOAD_LINK_DURATION:15 * 60 * 1000,
    MAX_DOWNLOAD_LINKS:10000,
    MAX_REDIRECTS:6,

    REQUEST_TIMEOUT:30_000,
    HEADERS_TIMEOUT:35_000,
    KEEP_ALIVE_TIMEOUT:5_000,
    SHUTDOWN_TIMEOUT:10_000
};

const ENCRYPTION = {
    MAGIC:Buffer.from("ANTON1\0\0"),
    IV_LENGTH:12,
    TAG_LENGTH:16,
    SALT:Buffer.from("fuck-uc-api-salt-v1"),
    INFO:Buffer.from("fuck-uc-response-aes-256-gcm-v1"),
    XSSI_PREFIX:")]}'\n"
};

const COOKIE_NAMES = ["__Anton_li", "__li", "__Ii"];
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.name="HttpError";
        this.status=status;
    }
}

class Configuration {
    constructor() {
        this.production=process.env.NODE_ENV === "production";
        this.port=this.readInteger("PORT", DEFAULTS.PORT);
        this.origin=this.readRequired("APP_ORIGIN");

        this.cookies={
            __pus:this.readRequired("UC_PUS"),
            __puus:this.readRequired("UC_PUUS")
        };

        this.email=this.readRequired("UC_EMAIL");
        this.password=this.readRequired("UC_PASSWORD");

        this.download={
            secret:this.readRequired("DOWNLOAD_LINK_SECRET"),
            duration:DEFAULTS.DOWNLOAD_LINK_DURATION,
            maxLinks:DEFAULTS.MAX_DOWNLOAD_LINKS
        };

        if (this.download.secret.length < 32)
            throw new Error("DOWNLOAD_LINK_SECRET minimal 32 karakter.");

        this.session={
            cookieNames:COOKIE_NAMES,
            duration:DEFAULTS.SESSION_DURATION,
            maxClockSkew:DEFAULTS.MAX_CLOCK_SKEW,
            nonceLifetime:DEFAULTS.NONCE_LIFETIME,
            maxNonces:DEFAULTS.MAX_NONCES,
            maxSessions:DEFAULTS.MAX_SESSIONS
        };

        this.limits={
            global:this.readInteger("GLOBAL_RATE_LIMIT", 100),
            auth:this.readInteger("AUTH_RATE_LIMIT", 13),
            preview:this.readInteger("PREVIEW_RATE_LIMIT", 10),
            download:this.readInteger("DOWNLOAD_RATE_LIMIT", 5)
        };

        this.concurrency={
            preview:this.readInteger("PREVIEW_CONCURRENCY", 3),
            download:this.readInteger("DOWNLOAD_CONCURRENCY", 2)
        };

        this.maxPreviewVideos=DEFAULTS.MAX_PREVIEW_VIDEOS;
        this.trustProxy=process.env.TRUST_PROXY;

        this.validateOrigin();
        this.validateTrustProxy();
    }

    readRequired(name) {
        const value=process.env[name];
        return value.trim();
    }

    readInteger(name, fallback) {
        const raw = process.env[name];

        if (raw === undefined || raw === "")
            return fallback;

        if (!/^\d+$/.test(raw))
            throw new Error(`${name} must be a positive integer.`);

        const value = Number(raw);

        if (!Number.isSafeInteger(value) || value < 1)
            throw new Error(`${name} must be a positive integer.`);

        return value;
    }

    validateOrigin() {
        let parsed;

        try { parsed = new URL(this.origin); }
        catch { throw new Error("APP_ORIGIN must be a valid origin."); }

        const invalid =
            parsed.origin !== this.origin ||
            parsed.pathname !== "/" ||
            parsed.search !== "" ||
            parsed.hash !== "" ||
            parsed.username !== "" ||
            parsed.password !== "";

        if (invalid)
            throw new Error("APP_ORIGIN must contain only an origin.");

        if (this.production && parsed.protocol !== "https:")
            throw new Error("Production requires HTTPS.");

        this.parsedOrigin = parsed;
    }

    validateTrustProxy() {
        if (!this.trustProxy)
           return;

        if (this.trustProxy === "true")
            throw new Error("Use an explicit TRUST_PROXY value, not true.");

        if (this.trustProxy === "false")
            this.trustProxy = false;
    }
}

class Cryptography {
    static hash(value) {
        return crypto
            .createHash("sha256")
            .update(value)
            .digest("hex");
    }

    static randomToken(bytes = 32) {
        return crypto
            .randomBytes(bytes)
            .toString("base64url");
    }

    static sign(secret, payload) {
        return crypto
            .createHmac("sha256", secret)
            .update(payload)
            .digest("hex");
    }

    static safeCompare(first, second) {
        if (typeof first !== "string" || typeof second !== "string")
            return false;

        const a = Buffer.from(first);
        const b = Buffer.from(second);

        if (a.length !== b.length)
            return false;

        return crypto.timingSafeEqual(a, b);
    }

    static decodeKey(value) {
        if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value))
            throw new HttpError(400, "Encryption key tidak valid.");

        const decoded = Buffer.from(value, "base64url");

        if (decoded.length !== 32 || decoded.toString("base64url") !== value)
            throw new HttpError(400, "Encryption key tidak valid.");

        return decoded;
    }

    static deriveKey(keyMaterial) {
        const key = Buffer.isBuffer(keyMaterial)
            ? keyMaterial
            : this.decodeKey(keyMaterial);

        return Buffer.from(
            crypto.hkdfSync(
                "sha256",
                key,
                ENCRYPTION.SALT,
                ENCRYPTION.INFO,
                32
            )
        );
    }

    static encrypt(data, keyMaterial) {
        const key = this.deriveKey(keyMaterial);

        const payload = [
           null,
           null,
           data,
           null,
           null,
        ];

        const plaintext = Buffer.from(
            ENCRYPTION.XSSI_PREFIX +
            JSON.stringify(payload),
            "utf8"
        );

        const iv = crypto.randomBytes(ENCRYPTION.IV_LENGTH);

        const cipher = crypto.createCipheriv(
            "aes-256-gcm",
            key, iv,
            { authTagLength: ENCRYPTION.TAG_LENGTH }
        );

        cipher.setAAD(ENCRYPTION.MAGIC);

        const ciphertext = Buffer.concat([
            cipher.update(plaintext),
            cipher.final()
        ]);

        const authTag = cipher.getAuthTag();

        return Buffer.concat([
            ENCRYPTION.MAGIC,
            iv,
            authTag,
            ciphertext
        ]);
    }
}

class Response {
    static reject(res, status, message) {
        return res
            .status(status)
            .json({
                status,
                msg: message
            });
    }

    static encrypted(res, status, data, key) {
        const buffer = Cryptography.encrypt(data, key);

        res.status(status);

        res.set({
            "Content-Type": "application/octet-stream",
            "Content-Length": String(buffer.length),
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff"
        });

        return res.end(buffer);
    }
}

class SessionManager {
    constructor(config) {
        this.config = config;
        this.sessions = new Map();
        this.cleanupTimer = null;
    }

    create() {
        this.cleanup();

        if (this.sessions.size >= this.config.session.maxSessions)
            throw new HttpError(503, "Kapasitas session server penuh.");

        const token = Cryptography.randomToken(32);
        const requestKey = Cryptography.randomToken(32);
        const now = Date.now();

        const session = {
            createdAt: now,
            expiresAt: now + this.config.session.duration,
            requestKey,
            nonces: new Map()
        };

        const sessionId = Cryptography.hash(token);

        this.sessions.set(sessionId, session);

        return {
            token,
            requestKey,
            expiresAt: session.expiresAt
        };
    }

    get(token) {
        if (typeof token !== "string")
            return null;

        const sessionId = Cryptography.hash(token);
        const session = this.sessions.get(sessionId);

        if (!session)
            return null;

        if (session.expiresAt <= Date.now()) {
            this.sessions.delete(sessionId);
            return null;
        }

        return session;
    }

    destroy(token) {
        if (typeof token !== "string")
           return;

        const sessionId = Cryptography.hash(token);

        this.sessions.delete(sessionId);
    }

    cleanupNonces(session, now) {
        for (const [nonce, timestamp] of session.nonces) {
            if (now - timestamp > this.config.session.nonceLifetime)
                session.nonces.delete(nonce);
        }
    }

    cleanup() {
        const now = Date.now();

        for (const [id, session] of this.sessions) {
            if (session.expiresAt <= now) {
                this.sessions.delete(id);
                continue;
            }

            this.cleanupNonces(session, now);
        }
    }

    startCleanup() {
        if (this.cleanupTimer)
           return;

        this.cleanupTimer = setInterval(() => this.cleanup(), 60_000);

        this.cleanupTimer.unref();
    }

    stopCleanup() {
        if (!this.cleanupTimer)
           return;

        clearInterval(this.cleanupTimer);
        this.cleanupTimer = null;
    }

    get size() {
        return this.sessions.size;
    }
}

class DownloadLinkManager {
    constructor(config) {
        this.config = config;
        this.links = new Map();
        this.cleanupTimer = null;
    }

    cleanup() {
        const now = Date.now();

        for (const [id, link] of this.links) {
            if (link.expiresAt <= now)
                this.links.delete(id);
        }
    }

    create({
        videoUrl,
        fileName,
        size,
        contentType
    }) {
        this.cleanup();

        if (this.links.size >= this.config.download.maxLinks)
            throw new HttpError(503, "Kapasitas download link server penuh.");

        const id = Cryptography.randomToken(12);
        const expiresAt = Date.now() + this.config.download.duration;

        const signature = Cryptography.sign(
            this.config.download.secret,
            `${id}.${expiresAt}`
        );

        this.links.set(id, {
            videoUrl,
            fileName,
            size,
            contentType,
            expiresAt
        });

        const url = new URL(`/c/${id}?he=${signature}`, this.config.origin);

        return {
            url: url.href,
            expiresAt
        };
    }

    get(id, signature) {
        if (typeof id !== "string" || !/^[A-Za-z0-9_-]{16}$/.test(id))
            return null;

        if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature))
            return null;

        const link = this.links.get(id);

        if (!link)
            return null;

        if (link.expiresAt <= Date.now()) {
            this.links.delete(id);
            return null;
        }

        const expected = Cryptography.sign(
            this.config.download.secret,
            `${id}.${link.expiresAt}`
        );

        if (!Cryptography.safeCompare(signature, expected))
            return null;

        return link;
    }

    startCleanup() {
        if (this.cleanupTimer)
           return;

        this.cleanupTimer = setInterval(() => this.cleanup(), 60_000);

        this.cleanupTimer.unref();
    }

    stopCleanup() {
        if (!this.cleanupTimer)
           return;

        clearInterval(this.cleanupTimer);
        this.cleanupTimer = null;
    }
}

class CookieManager {
    constructor(config) {
        this.names = config.session.cookieNames;

        this.options = {
            httpOnly: true,
            secure: config.production,
            sameSite: "strict",
            path: "/",
            maxAge: config.session.duration
        };

        this.clearOptions = {
            httpOnly: true,
            secure: config.production,
            sameSite: "strict",
            path: "/"
        };
    }

    split(token) {
        const chunkSize = Math.ceil(token.length / 3);

        return [
            token.slice(0, chunkSize),
            token.slice(chunkSize, chunkSize * 2),
            token.slice(chunkSize * 2)
        ];
    }

    set(res, token) {
        const chunks = this.split(token);

        for (const [index, name] of this.names.entries()) {
            res.cookie(
                name,
                chunks[index],
                this.options
            );
        }
    }

    read(req) {
        const cookies = req.cookies || {};
        const chunks = this.names.map(name => cookies[name]);

        const invalidChunk = chunks.some(value => {
            return (
                typeof value !== "string" ||
                !/^[A-Za-z0-9_-]{1,20}$/.test(value)
            );
        });

        if (invalidChunk)
            return null;

        const token = chunks.join("");

        if (!/^[A-Za-z0-9_-]{43}$/.test(token))
            return null;

        return token;
    }

    clear(res) {
        for (const name of this.names) {
            res.clearCookie(name, this.clearOptions);
        }
    }
}

class Validator {
    static keys(body, allowed) {
        const keys = Object.keys(body);

        const invalid =
            keys.length !== allowed.length ||
            keys.some(key => !allowed.includes(key));

        if (invalid)
            throw new HttpError(400, ":(");
    }

    static input(value) {
        if (typeof value !== "string" || value.length === 0 || value.length > 2048 || value !== value.trim())
            throw new HttpError(400, "URL tidak valid.");

        let parsed;

        try {
            parsed = new URL(value);
        } catch {
            throw new HttpError(400, "Format URL tidak valid.");
        }

        const allowedHosts = ["uc-share.com", "www.uc-share.com"];

        if (!allowedHosts.includes(parsed.hostname))
            throw new HttpError(400, "Domain UC Share tidak diizinkan.");

        if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || parsed.hash)
            throw new HttpError(400, "Komponen URL tidak diizinkan.");

        return parsed.href;
    }

    static fid(value) {
        if (typeof value !== "string" || value.length < 1 || value.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(value))
            throw new HttpError(400, ":(");

        return value;
    }

    static upstreamURL(value, fieldName = "URL") {
        if (typeof value !== "string" || value.length === 0 || value.length > 8192)
            throw new HttpError(502, `${fieldName} upstream tidak valid.`);

        let parsed;

        try {
            parsed = new URL(value);
        } catch {
            throw new HttpError(502, `${fieldName} upstream tidak valid.`);
        }

        if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port)
            throw new HttpError(502, `${fieldName} upstream ditolak.`);

        return parsed.href;
    }

    static fileName(value, fallback = "video.mp4") {
        if (typeof value !== "string" || !value.trim())
            return fallback;

        const sanitized = value
            .replace(/[\\/:*?"<>|\x00-\x1F]/g, "_")
            .trim()
            .slice(0, 180);

        return sanitized || fallback;
    }
}

class RateLimiter {
    static create({
        windowMs = 60_000,
        max = 30,
        message = ":("
    } = {}) {
        return rateLimit({
            windowMs,
            limit: max,
            standardHeaders: "draft-8",
            legacyHeaders: false,

            handler(req, res) {
                return Response.reject(
                    res,
                    429,
                    message
                );
            }
        });
    }

    static initialize(config) {
        return {
            global: this.create({
                max: config.limits.global
            }),

            auth: this.create({
                windowMs: 15 * 60_000,
                max: config.limits.auth
            }),

            preview: this.create({
                max: config.limits.preview
            }),

            download: this.create({
                max: config.limits.download
            })
        };
    }
}

class ConcurrencyLimiter {
    constructor(max) {
        this.max = max;
        this.active = 0;
        this.middleware = this.handle.bind(this);
    }

    handle(req, res, next) {
        if (this.active >= this.max)
            return Response.reject(res, 503, "Server sedang sibuk.");

        this.active++;

        let released = false;

        const release = () => {
            if (released)
               return;

            released = true;
            this.active--;
        };

        res.once("finish", release);
        res.once("close", release);

        next();
    }
}

class Authentication {
    constructor(config, sessions, cookies) {
        this.config = config;
        this.sessions = sessions;
        this.cookies = cookies;

        this.origin = this.validateOrigin.bind(this);
        this.json = this.validateJson.bind(this);

        this.session = this.authenticate.bind(this);
        this.signature = this.authenticateSignature.bind(this);

        this.protect = this.protectApi.bind(this);
    }

    validateOrigin(req, res, next) {
        const origin = req.get("origin");

        if (!origin || origin !== this.config.origin)
            return Response.reject(res, 403, "-1 O end N");

        next();
    }

    validateJson(req, res, next) {
        if (!req.is("application/json"))
            return Response.reject(res, 415, "-1 C end T");

        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
            return Response.reject(res, 400, "JSON ?");

        next();
    }

    authenticate(req, res, next) {
        const token = this.cookies.read(req);

        if (!token) {
            this.cookies.clear(res);
            return Response.reject(res, 401, ":(");
        }

        const session = this.sessions.get(token);

        if (!session) {
            this.sessions.destroy(token);
            this.cookies.clear(res);
            return Response.reject(res, 401, ":(");
        }

        req.sessionToken = token;
        req.session = session;

        next();
    }

    authenticateSignature(req, res, next) {
        const timestamp = req.get("x-timestamp");
        const nonce = req.get("x-nonce");
        const signature = req.get("x-signature");

        if (typeof timestamp !== "string" || !/^\d{13}$/.test(timestamp))
            return Response.reject(res, 401, ":(");

        if (typeof nonce !== "string" || !/^[a-zA-Z0-9_-]{20,100}$/.test(nonce))
            return Response.reject(res, 401, ":(");

        if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature))
            return Response.reject(res, 401, ":(");

        const now = Date.now();
        const requestTime = Number(timestamp);

        if (!Number.isSafeInteger(requestTime) || Math.abs(now - requestTime) > this.config.session.maxClockSkew)
            return Response.reject(res, 401, ":(");

        const session = req.session;
        this.sessions.cleanupNonces(session, now);

        if (session.nonces.has(nonce))
            return Response.reject(res, 409, ":(");

        if (session.nonces.size >= this.config.session.maxNonces)
            return Response.reject(res, 429, ":(");

        const bodyDigest = Cryptography.hash(req.rawBody || Buffer.alloc(0));
        const canonical = [
            req.method.toUpperCase(),
            req.originalUrl,
            timestamp,
            nonce,
            bodyDigest
        ].join("\n");

        const expected = Cryptography.sign(session.requestKey, canonical);

        if (!Cryptography.safeCompare(signature, expected))
            return Response.reject(res, 401, ":(");

        session.nonces.set(nonce, now);

        next();
    }

    protectApi(req, res, next) {
        if (req.method !== "POST") {
            res.setHeader("Allow", "POST");
            return Response.reject(res, 405, ":(");
        }

        this.origin(req, res, () => {
            this.json(req, res, () => {
                this.session(req, res, () => {
                    this.signature(req, res, next);
                });
            });
        });
    }
}

class UCDriveService {
    constructor(config) {
        this.email = config.email;
        this.password = config.password;
        this.cookies = config.cookies;
    }

    async create(url) {
        const UC = new UC_Drive({
            input: url,
            cookies: this.cookies,
            email: this.email,
            password: this.password
        });

        await UC.login();

        return UC;
    }

    async preview(url) {
        const drive = await this.create(url);
        return drive.preview_all();
    }

    async download(url, fid) {
        const drive = await this.create(url);
        return drive.download({
            fid
        });
    }
}

class ApiController {
    constructor(config, sessions, cookies, drive, downloadLinks) {
        this.config = config;
        this.sessions = sessions;
        this.cookies = cookies;
        this.drive = drive;
        this.downloadLinks = downloadLinks;
    }

    createSession = (req, res, next) => {
        try {
            Validator.keys(req.body, ["clientKey"]);

            const clientKey = Cryptography.decodeKey(req.body.clientKey);
            const session = this.sessions.create();

            this.cookies.set(res, session.token);

            return Response.encrypted(res, 201, {
                status: 201,
                requestKey: session.requestKey,
                expiresAt: session.expiresAt
            }, clientKey);
        } catch (error) {
            next(error);
        }
    };

    logout = (req, res) => {
        const response = {
            status: 200,
            message: "Logout (OK)"
        };

        const buffer = Cryptography.encrypt(response, req.session.requestKey);
        this.sessions.destroy(req.sessionToken);
        this.cookies.clear(res);

        res.status(200);

        res.set({
            "Content-Type": "application/octet-stream",
            "Content-Length": String(buffer.length),
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            "Pragma": "no-cache",
            "X-Content-Type-Options": "nosniff"
        });

        return res.end(buffer);
    };

    preview = async (req, res, next) => {
        try {
            Validator.keys(req.body, ["url"]);

            const url = Validator.input(req.body.url);
            const result = await this.drive.preview(url);

            if (!result || typeof result !== "object" || Array.isArray(result) || !Array.isArray(result.videos))
                throw new HttpError(502, "Opssss. lapor masalah ini ke admin!.");

            if (result.videos.length > this.config.maxPreviewVideos)
                throw new HttpError(502, "Jumlah video melebihi batas.");

            return Response.encrypted(res, 200, result, req.session.requestKey);
        } catch (error) {
            next(error);
        }
    };

    download = async (req, res, next) => {
        try {
            Validator.keys(req.body, ["url", "fid"]);

            const url = Validator.input(req.body.url);
            const fid = Validator.fid(req.body.fid);

            const result = await this.drive.download(url, fid);

            if (result?.status !== 200 || !result?.metadata?.data)
                throw new HttpError(502, "Opssss. lapor masalah ini ke admin!");

            const data = result.metadata.data;

            const videoList = Array.isArray(data.video_list)
                ? data.video_list
                : [];

            const defaultResolution = data.default_resolution;

            const selected =
                videoList.find(item => {
                    return (
                        item?.resolution === defaultResolution &&
                        item?.success &&
                        item?.video_info?.url
                    );
                }) ||
                videoList.find(item => {
                    return (
                        item?.success &&
                        item?.video_info?.url
                    );
                }) ||
                videoList.find(item => {
                    return item?.video_info?.url;
                });

            if (!selected?.video_info?.url)
                throw new HttpError(502, "URL video tidak ditemukan.");

            const videoUrl = Validator.upstreamURL(selected.video_info.url, "Video URL");
            const thumbnail = data.thumbnail
                ? Validator.upstreamURL(data.thumbnail, "Thumbnail URL")
                : null;
            const duration = Number(data.meta?.duration);
            const size = Number(data.size);
            let fileName = Validator.fileName(result.file_name);

            if (!/\.mp4$/i.test(fileName))
                fileName += ".mp4";

            const download = this.downloadLinks.create({
                videoUrl,
                fileName,
                size: Number.isFinite(size) && size >= 0
                    ? size
                    : null,
                contentType: "video/mp4"
            });

            const response = {
                status: 200,
                file_name: fileName,
                fid: result.fid,
                resolution: selected.resolution,
                size: Number.isFinite(size) && size >= 0
                    ? size
                    : null,
                duration: Number.isFinite(duration) && duration >= 0
                    ? duration
                    : null,
                download_url: download.url,
                expires_at: download.expiresAt,
                thumbnail
            };

            return Response.encrypted(
                res,
                200,
                response,
                req.session.requestKey
            );
        } catch (error) {
            next(error);
        }
    };

    streamDownload = async (req, res, next) => {
        const link = this.downloadLinks.get(req.params.id, req.query.he);

        if (!link)
            return Response.reject(res, 404, "Download link tidak valid atau sudah kedaluwarsa.");

        const controller = new AbortController();

        let timeout = null;
        let upstream = null;

        const abortDownload = () => {
            if (!res.writableEnded)
                controller.abort();
        };

        res.once("close", abortDownload);

        try {
            let upstreamURL = link.videoUrl;
            let redirectCount = 0;

            const headers = {};

            if (req.headers.range)
                headers.Range = req.headers.range;

            while (true) {
                timeout = setTimeout(() => {
                    controller.abort();
                }, DEFAULTS.REQUEST_TIMEOUT);

                timeout.unref();

                upstream = await fetch(upstreamURL, {
                    method: "GET",
                    headers,
                    redirect: "manual",
                    signal: controller.signal
                });

                clearTimeout(timeout);
                timeout = null;

                if (!REDIRECT_STATUS.has(upstream.status))
                    break;

                const location = upstream.headers.get("location");
                if (!location)
                    throw new HttpError(502, "Redirect upstream tidak valid.");

                if (redirectCount >= DEFAULTS.MAX_REDIRECTS)
                    throw new HttpError(502, "Terlalu banyak redirect upstream.");

                await upstream.body?.cancel();

                upstreamURL = Validator.upstreamURL(
                    new URL(location, upstreamURL).href,
                    "Redirect URL"
                );

                redirectCount++;
            }

            if (upstream.status !== 200 && upstream.status !== 206)
                throw new HttpError(502, "Gagal mengambil video dari upstream.");

            if (!upstream.body)
                throw new HttpError(502, "Stream video tidak tersedia.");

            const asciiName = link.fileName
                .replace(/[^\x20-\x7E]/g, "_")
                .replace(/["\\]/g, "_");

            const disposition =
                `attachment; filename="${asciiName}"; ` +
                `filename*=UTF-8''${encodeURIComponent(link.fileName)}`;

            res.status(upstream.status);

            res.set({
                "Content-Type": link.contentType || "video/mp4",
                "Content-Disposition": disposition,
                "Cache-Control": "private, no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
                "X-Content-Type-Options": "nosniff",
                "Accept-Ranges": "bytes"
            });

            const contentLength = upstream.headers.get("content-length");
            const contentRange = upstream.headers.get("content-range");

            if (contentLength && /^\d+$/.test(contentLength))
                res.setHeader("Content-Length", contentLength);

            if (contentRange)
                res.setHeader("Content-Range", contentRange);

            await pipeline(Readable.fromWeb(upstream.body), res);
        } catch (error) {
            if (timeout)
                clearTimeout(timeout);

            if (res.destroyed || res.writableEnded)
                return;

            if (res.headersSent) {
                res.destroy(error);
                return;
            }

            next(error);
        } finally {
            res.removeListener("close", abortDownload);
        }
    };
}

class Server {
    constructor(config) {
        this.config = config;
        this.app = express();

        this.sessions = new SessionManager(config);
        this.cookies = new CookieManager(config);
        this.drive = new UCDriveService(config);
        this.downloadLinks = new DownloadLinkManager(config);

        this.authentication = new Authentication(
            config,
            this.sessions,
            this.cookies
        );

        this.controller = new ApiController(
            config,
            this.sessions,
            this.cookies,
            this.drive,
            this.downloadLinks
        );

        this.limiters = RateLimiter.initialize(config);

        this.previewConcurrency = new ConcurrencyLimiter(config.concurrency.preview);
        this.downloadConcurrency = new ConcurrencyLimiter(config.concurrency.download);

        this.server=null;
        this.shutdownTimer=null;

        this.shutdown=this.shutdown.bind(this);
    }

    configureExpress() {
        const app = this.app;

        if (this.config.trustProxy)
            app.set("trust proxy", this.config.trustProxy);

        app.disable("x-powered-by");

        app.use(
            helmet({
                contentSecurityPolicy: {
                    directives: {
                        defaultSrc: ["'self'"],
                        baseUri: ["'self'"],
                        frameAncestors: ["'none'"],
                        objectSrc: ["'none'"],
                        formAction: ["'self'"],
                        scriptSrc: ["'self'"],
                        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
                        fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
                        imgSrc: ["'self'", "data:", "https:"],
                        connectSrc: ["'self'"],
                        mediaSrc: ["'self'", "https:"],
                        upgradeInsecureRequests:
                            this.config.production
                                ? []
                                : null
                    }
                },
                crossOriginEmbedderPolicy: false
            })
        );

        app.use((req, res, next) => {
            res.setHeader("X-Content-Type-Options", "nosniff");
            res.setHeader("Referrer-Policy", "no-referrer");
            res.setHeader("Cache-Control", "no-store");
            res.setHeader("Pragma", "no-cache");

            next();
        });

        app.use(
            express.json({
                limit: "8kb",
                strict: true,
                type: "application/json",
                verify(req, res, buffer) {
                    req.rawBody = Buffer.from(buffer);
                }
            })
        );

        app.use(cookieParser());
        app.use("/1", this.limiters.global);
    }

    configureRoutes() {
        const app = this.app;
        const auth = this.authentication;

        app.post(
            "/1/2948/1938/22",
            this.limiters.auth,
            auth.origin,
            auth.json,
            this.controller.createSession
        );

        app.post(
            "/1/1104/3729/22",
            auth.protect,
            this.controller.logout
        );

        app.post(
            "/1/6482/2957/22",
            auth.protect,
            this.limiters.preview,
            this.previewConcurrency.middleware,
            this.controller.preview
        );

        app.post(
            "/1/8472/5629/22",
            auth.protect,
            this.limiters.download,
            this.downloadConcurrency.middleware,
            this.controller.download
        );

        app.get(
            "/c/:id",
            this.limiters.download,
            this.downloadConcurrency.middleware,
            this.controller.streamDownload
        );

        app.use("/1", (req, res) => {
            return Response.reject(res, 404, "");
        });

        app.use(
            express.static(
                path.join(__dirname, "public"),
                {
                    dotfiles: "deny",
                    index: "index.html",
                    redirect: false,
                    fallthrough: true
                }
            )
        );
    }

    configureErrorHandler() {
        this.app.use((error, req, res, next) => {
            if (res.headersSent)
                return next(error);

            let status = Number.isInteger(error.status)
                ? error.status
                : 500;

            let message = status >= 500
                ? "Terjadi kesalahan internal server."
                : error.message;

            if (error instanceof SyntaxError && error.status === 400) {
                status=400;
                message="Format JSON tidak valid.";
            }

            if (error.type === "entity.too.large") {
                status=413;
                message="Ukuran request terlalu besar.";
            }

            if (error.type === "entity.parse.failed") {
                status=400;
                message="Format JSON tidak valid.";
            }

            if (status >= 500) {
                console.error("[INTERNAL ERROR]", {
                    method: req.method,
                    path: req.path,
                    message: error.message,
                    timestamp: new Date().toISOString()
                });
            }

            return Response.reject(res, status, message);
        });
    }

    configure() {
        this.configureExpress();
        this.configureRoutes();
        this.configureErrorHandler();
        return this;
    }

    listen() {
        this.sessions.startCleanup();
        this.downloadLinks.startCleanup();

        this.server = this.app.listen(this.config.port);

        this.server.requestTimeout=DEFAULTS.REQUEST_TIMEOUT;
        this.server.headersTimeout=DEFAULTS.HEADERS_TIMEOUT;
        this.server.keepAliveTimeout=DEFAULTS.KEEP_ALIVE_TIMEOUT;

        this.server.on("error", () => {
            this.sessions.stopCleanup();
            this.downloadLinks.stopCleanup();
            process.exitCode = 1;
        });

        process.once("SIGTERM", () => this.shutdown("SIGTERM"));
        process.once("SIGINT", () => this.shutdown("SIGINT"));

        return this.server;
    }

    shutdown(signal) {
        if (!this.server)
           return;

        this.sessions.stopCleanup();
        this.downloadLinks.stopCleanup();

        this.shutdownTimer = setTimeout(() => {
            process.exit(1);
        }, DEFAULTS.SHUTDOWN_TIMEOUT);

        this.shutdownTimer.unref();

        this.server.close(error => {
            if (this.shutdownTimer) {
                clearTimeout(this.shutdownTimer);
                this.shutdownTimer = null;
            }

            if (error)
                process.exitCode = 1;
        });

        this.server.closeIdleConnections?.();
    }

    static start() {
        const config = new Configuration();
        const server = new Server(config);
        return server
            .configure()
            .listen();
    }
}

Server.start();