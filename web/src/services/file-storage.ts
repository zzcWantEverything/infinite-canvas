import localforage from "localforage";
import { nanoid } from "nanoid";

import { currentCloudUserId, getCloudMediaUrls, isCloudEnabled, objectKeyFor, recordObjectKey, trackCloudUpload, uploadToCloud } from "@/services/canvas-cloud";
import { withLocalProxy } from "@/stores/use-config-store";

export type UploadedFile = { url: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number };

const store = localforage.createInstance({ name: "infinite-canvas", storeName: "media_files" });
const videoPreviewStore = localforage.createInstance({ name: "infinite-canvas", storeName: "video_previews" });
const taskVideoPreviewStore = localforage.createInstance({ name: "infinite-canvas", storeName: "task_video_previews" });
const objectUrls = new Map<string, string>();
const videoPreviewUrls = new Map<string, string>();
const taskVideoPreviewUrls = new Map<string, string>();
const videoPreviewInflight = new Map<string, Promise<string | null>>();
const taskVideoPreviewInflight = new Map<string, Promise<string | null>>();

const VIDEO_PREVIEW_VERSION = 1;
const VIDEO_PREVIEW_MAX_EDGE = 480;
const VIDEO_PREVIEW_TIMEOUT_MS = 15_000;
const TASK_VIDEO_PREVIEW_MAX_ITEMS = 240;

type StoredVideoPreview = { version: number; blob?: Blob };
type StoredTaskVideoPreview = { version: number; blob: Blob; updatedAt: number };

export async function uploadMediaFile(input: string | Blob, prefix = "file"): Promise<UploadedFile> {
    const blob = typeof input === "string" ? await (await fetch(withLocalProxy(input))).blob() : input;
    const storageKey = `${prefix}:${nanoid()}`;
    await store.setItem(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    const meta = blob.type.startsWith("video/") ? await readVideoMeta(url) : blob.type.startsWith("audio/") ? await readAudioMeta(url) : {};
    // 云端同步是 fire-and-forget：本地 blob 已经秒回显，上传在后台进行，失败静默。
    // 但要登记成「进行中的上传」，推送画布文档前会等它落地，否则会存成本地键。
    trackCloudUpload(syncMediaToCloud(storageKey, blob, prefix, meta));
    return { url, storageKey, bytes: blob.size, mimeType: blob.type || "application/octet-stream", ...meta };
}


/**
 * 把一份已经存在本地的 blob 补传云端（导入画布时用）。
 * 导入只把素材写进 IndexedDB，不补传的话文档里永远存成本地键，换设备就是空白。
 */
export async function syncStoredBlob(storageKey: string, blob: Blob) {
    const prefix = storageKey.split(":")[0] || "file";
    const meta = blob.type.startsWith("video/") ? await readVideoMeta(URL.createObjectURL(blob)) : {};
    trackCloudUpload(syncMediaToCloud(storageKey, blob, prefix, meta));
}

export async function resolveMediaUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    // 云端对象键：换设备加载后 doc 里的 storageKey 直接就是 objectKey。
    if (storageKey.startsWith("media/")) {
        const urls = (await getCloudMediaUrls([storageKey]).catch(() => null)) ?? {};
        return urls[storageKey] || fallback;
    }
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const blob = await store.getItem<Blob>(storageKey);
    if (blob) {
        const url = URL.createObjectURL(blob);
        objectUrls.set(storageKey, url);
        return url;
    }
    // 本地没有 blob：换设备 / 清缓存后，靠 objectKey 换签名地址回放。
    const objectKey = await objectKeyFor(storageKey);
    if (objectKey) {
        const urls = (await getCloudMediaUrls([objectKey]).catch(() => null)) ?? {};
        const url = urls[objectKey];
        if (url) return url;
    }
    return fallback;
}

export async function getMediaBlob(storageKey: string) {
    return store.getItem<Blob>(storageKey);
}

export async function setMediaBlob(storageKey: string, blob: Blob) {
    await store.setItem(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

async function deleteVideoPreview(key: string) {
    const url = videoPreviewUrls.get(key);
    if (url) URL.revokeObjectURL(url);
    videoPreviewUrls.delete(key);
    await videoPreviewStore.removeItem(key).catch(() => undefined);
}

/**
 * 解析视频卡片缩略图：
 * - 优先命中本地 IndexedDB 首帧 WebP 缓存（0 流量）；
 * - 若本机 media_files 有本地 blob，直接从本地 blob 抽首帧并缓存（0 流量）；
 * - 对远程云端视频默认不触发网络拉流（allowRemote=false），彻底杜绝 /canvas 列表页偷跑视频流量。
 */
export async function resolveVideoPreview(
    storageKey?: string,
    fallbackUrl = "",
    options?: { allowRemote?: boolean },
): Promise<{ posterUrl: string | null; videoUrl: string | null }> {
    if (storageKey) {
        const cached = videoPreviewUrls.get(storageKey);
        if (cached) return { posterUrl: cached, videoUrl: null };
        const stored = await videoPreviewStore.getItem<StoredVideoPreview>(storageKey).catch(() => null);
        if (stored?.version === VIDEO_PREVIEW_VERSION && stored.blob) {
            const url = URL.createObjectURL(stored.blob);
            videoPreviewUrls.set(storageKey, url);
            return { posterUrl: url, videoUrl: null };
        }
    }

    let videoUrl = "";
    if (storageKey && !storageKey.startsWith("media/")) {
        const cachedLocal = objectUrls.get(storageKey);
        if (cachedLocal) {
            videoUrl = cachedLocal;
        } else {
            const localBlob = await store.getItem<Blob>(storageKey).catch(() => null);
            if (localBlob) {
                videoUrl = URL.createObjectURL(localBlob);
                objectUrls.set(storageKey, videoUrl);
            }
        }
    }

    if (!videoUrl) {
        if (!options?.allowRemote) {
            return { posterUrl: null, videoUrl: null };
        }
        videoUrl = storageKey ? await resolveMediaUrl(storageKey, fallbackUrl) : fallbackUrl;
    }
    if (!videoUrl) return { posterUrl: null, videoUrl: null };

    const inflightKey = storageKey || videoUrl;
    let task = videoPreviewInflight.get(inflightKey);
    if (!task) {
        task = (async () => {
            const blob = await captureVideoThumbnailBlob(videoUrl);
            if (!blob) return null;
            const posterUrl = URL.createObjectURL(blob);
            if (storageKey) {
                videoPreviewUrls.set(storageKey, posterUrl);
                await videoPreviewStore.setItem<StoredVideoPreview>(storageKey, { version: VIDEO_PREVIEW_VERSION, blob }).catch(() => undefined);
            }
            return posterUrl;
        })().finally(() => {
            videoPreviewInflight.delete(inflightKey);
        });
        videoPreviewInflight.set(inflightKey, task);
    }

    const posterUrl = await task;
    if (posterUrl) return { posterUrl, videoUrl: null };
    return { posterUrl: null, videoUrl: videoUrl.startsWith("blob:") ? videoUrl : null };
}

export async function getCachedTaskVideoPreview(taskId: string): Promise<string | null> {
    if (!taskId) return null;
    const cached = taskVideoPreviewUrls.get(taskId);
    if (cached) return cached;
    const stored = await taskVideoPreviewStore.getItem<StoredTaskVideoPreview>(taskId).catch(() => null);
    if (stored?.version === VIDEO_PREVIEW_VERSION && stored.blob) {
        const existing = taskVideoPreviewUrls.get(taskId);
        if (existing) return existing;
        const url = URL.createObjectURL(stored.blob);
        taskVideoPreviewUrls.set(taskId, url);
        return url;
    }
    return null;
}

async function pruneTaskVideoPreviews() {
    const entries: Array<{ key: string; updatedAt: number }> = [];
    await taskVideoPreviewStore
        .iterate<StoredTaskVideoPreview, void>((value, key) => {
            entries.push({ key, updatedAt: value?.updatedAt || 0 });
        })
        .catch(() => undefined);
    if (entries.length <= TASK_VIDEO_PREVIEW_MAX_ITEMS) return;
    entries.sort((a, b) => a.updatedAt - b.updatedAt);
    const excess = entries.slice(0, entries.length - TASK_VIDEO_PREVIEW_MAX_ITEMS);
    await Promise.all(
        excess.map(async ({ key }) => {
            const url = taskVideoPreviewUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            taskVideoPreviewUrls.delete(key);
            await taskVideoPreviewStore.removeItem(key).catch(() => undefined);
        }),
    );
}

export async function ensureTaskVideoPreview(
    taskId: string,
    resolveVideoUrl: () => Promise<string>,
    signal?: AbortSignal,
): Promise<string | null> {
    if (!taskId) return null;
    const cached = await getCachedTaskVideoPreview(taskId);
    if (cached) return cached;
    if (signal?.aborted) return null;

    let task = taskVideoPreviewInflight.get(taskId);
    if (!task) {
        task = (async () => {
            const rawUrl = await resolveVideoUrl();
            if (!rawUrl || signal?.aborted) return null;
            const blob = await captureVideoThumbnailBlob(withLocalProxy(rawUrl), VIDEO_PREVIEW_MAX_EDGE, signal);
            if (!blob || signal?.aborted) return null;
            const existing = taskVideoPreviewUrls.get(taskId);
            if (existing) return existing;
            const posterUrl = URL.createObjectURL(blob);
            taskVideoPreviewUrls.set(taskId, posterUrl);
            await taskVideoPreviewStore
                .setItem<StoredTaskVideoPreview>(taskId, {
                    version: VIDEO_PREVIEW_VERSION,
                    blob,
                    updatedAt: Date.now(),
                })
                .catch(() => undefined);
            void pruneTaskVideoPreviews();
            return posterUrl;
        })().finally(() => {
            taskVideoPreviewInflight.delete(taskId);
        });
        taskVideoPreviewInflight.set(taskId, task);
    }

    return task;
}

export async function deleteStoredMedia(keys: Iterable<string>) {
    await Promise.all(
        Array.from(new Set(keys)).map(async (key) => {
            const url = objectUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            objectUrls.delete(key);
            await deleteVideoPreview(key);
            await store.removeItem(key);
        }),
    );
}

export async function cleanupUnusedMedia(usedData: unknown) {
    const usedKeys = collectMediaStorageKeys(usedData);
    const allUsedKeys = collectAllStorageKeys(usedData);
    const unused: string[] = [];
    await store.iterate((_value, key) => {
        if (!usedKeys.has(key)) unused.push(key);
    });
    const orphanPreviews: string[] = [];
    await videoPreviewStore.iterate((_value, key) => {
        if (!allUsedKeys.has(key)) orphanPreviews.push(key);
    });
    await Promise.all([
        ...unused.map((key) => store.removeItem(key)),
        ...orphanPreviews.map((key) => deleteVideoPreview(key)),
    ]);
}

export function collectMediaStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.includes(":")) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectMediaStorageKeys(child, keys)) : collectMediaStorageKeys(item, keys)));
    return keys;
}

function collectAllStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectAllStorageKeys(child, keys)) : collectAllStorageKeys(item, keys)));
    return keys;
}

async function captureVideoThumbnailBlob(url: string, maxEdge = VIDEO_PREVIEW_MAX_EDGE, signal?: AbortSignal): Promise<Blob | null> {
    if (typeof document === "undefined" || signal?.aborted) return null;
    const video = document.createElement("video");
    if (!url.startsWith("blob:") && !url.startsWith("data:")) {
        video.crossOrigin = "anonymous";
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";

    let timeoutId = 0;
    let onAbort: (() => void) | null = null;
    try {
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
            timeoutId = window.setTimeout(() => reject(new Error("Video preview timeout")), VIDEO_PREVIEW_TIMEOUT_MS);
        });
        const abortPromise = signal
            ? new Promise<never>((_resolve, reject) => {
                  onAbort = () => reject(new DOMException("Aborted", "AbortError"));
                  signal.addEventListener("abort", onAbort, { once: true });
              })
            : null;

        await Promise.race([
            (async () => {
                const metadataLoaded = waitForVideoEvent(video, "loadedmetadata");
                video.src = url;
                video.load();
                await metadataLoaded;

                if (Number.isFinite(video.duration) && video.duration > 0.15) {
                    const seeked = waitForVideoEvent(video, "seeked");
                    video.currentTime = Math.min(0.25, video.duration * 0.1);
                    await seeked;
                }
                if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
                    await waitForVideoEvent(video, "loadeddata");
                }
            })(),
            timeoutPromise,
            ...(abortPromise ? [abortPromise] : []),
        ]);

        if (signal?.aborted || !video.videoWidth || !video.videoHeight) return null;
        const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return null;
        context.drawImage(video, 0, 0, width, height);
        return await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((result) => resolve(result), "image/webp", 0.82);
        });
    } catch {
        return null;
    } finally {
        if (timeoutId) window.clearTimeout(timeoutId);
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        video.removeAttribute("src");
        video.load();
    }
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: "loadedmetadata" | "loadeddata" | "seeked") {
    return new Promise<void>((resolve, reject) => {
        const finish = () => {
            video.removeEventListener(eventName, finish);
            video.removeEventListener("error", fail);
            resolve();
        };
        const fail = () => {
            video.removeEventListener(eventName, finish);
            video.removeEventListener("error", fail);
            reject(new Error("Video preview load failed"));
        };
        video.addEventListener(eventName, finish);
        video.addEventListener("error", fail);
    });
}

function mediaKindFromPrefix(prefix: string) {
    if (prefix === "image") return "image";
    if (prefix === "audio") return "audio";
    if (prefix === "video") return "video";
    return "file";
}

// 上传成功后把 storageKey -> objectKey 的映射落盘，供跨设备回放。
async function syncMediaToCloud(storageKey: string, blob: Blob, prefix: string, meta: { width?: number; height?: number; durationMs?: number }) {
    const uid = currentCloudUserId();
    if (!uid || !isCloudEnabled()) return;
    try {
        const objectKey = await uploadToCloud(blob, mediaKindFromPrefix(prefix), blob.type || "application/octet-stream", {
            width: meta.width,
            height: meta.height,
            duration_ms: meta.durationMs,
            local_key: storageKey,
        });
        await recordObjectKey(storageKey, objectKey, uid);
    } catch {
        // 上传失败不打断使用：本地 blob 仍在，下次上传新素材时再补传。
    }
}

function readVideoMeta(url: string) {
    return new Promise<{ width: number; height: number; durationMs?: number }>((resolve) => {
        const video = document.createElement("video");
        const done = () => resolve({ width: video.videoWidth || 1280, height: video.videoHeight || 720, durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined });
        video.onloadedmetadata = done;
        video.onerror = done;
        video.src = url;
    });
}

function readAudioMeta(url: string) {
    return new Promise<{ durationMs?: number }>((resolve) => {
        const audio = document.createElement("audio");
        const done = () => resolve({ durationMs: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : undefined });
        audio.onloadedmetadata = done;
        audio.onerror = done;
        audio.src = url;
    });
}
