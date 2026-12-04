import axios from "axios";

import { humanizeUpstreamError } from "@/lib/upstream-error";
import { withLocalProxy } from "@/stores/use-config-store";

export type TaskMediaType = "video" | "image" | "audio" | "file";

export type UserTaskProperties = {
    input?: string;
    origin_model_name?: string;
    upstream_model_name?: string;
};

export type UserTaskItem = {
    id: number;
    created_at: number;
    updated_at: number;
    task_id: string;
    platform: string;
    user_id: number;
    group: string;
    quota: number;
    action: string;
    status: string;
    fail_reason: string;
    result_url?: string;
    legacy_video_available?: boolean;
    media_url?: string;
    media_object_key?: string;
    media_bytes?: number;
    media_mime_type?: string;
    result_discarded?: boolean;
    submit_time: number;
    start_time: number;
    finish_time: number;
    progress: string;
    properties?: UserTaskProperties;
};

export type UserTaskPage = {
    items: UserTaskItem[];
    total: number;
    page: number;
    pageSize: number;
};

export type TaskArtifactItem = {
    key: string;
    type: TaskMediaType;
    mime_type?: string;
    bytes?: number;
    content_url: string;
    content_path?: string;
};

export type TaskArtifactsResponse = {
    task_id: string;
    artifacts: TaskArtifactItem[];
    legacy_content_url?: string;
    legacy_content_path?: string;
};

export type ResolvedTaskMedia = {
    url: string;
    kind: TaskMediaType;
    mimeType: string;
    bytes?: number;
    objectKey?: string;
};

export const TASK_LIST_PAGE_SIZE = 20;

function normalizedBaseUrl(baseUrl: string): string {
    const clean = (baseUrl || "").trim().replace(/\/+$/, "");
    if (clean) return clean;
    return typeof window !== "undefined" ? window.location.origin : "";
}

export function taskModelName(task: Pick<UserTaskItem, "properties">): string {
    return (task.properties?.origin_model_name || task.properties?.upstream_model_name || "").trim();
}

export function taskMediaKind(action: string): TaskMediaType {
    const lower = (action || "").trim().toLowerCase();
    if (lower.includes("video") || lower === "remix") return "video";
    if (lower.includes("image")) return "image";
    if (lower.includes("audio") || lower === "music" || lower === "lyrics") return "audio";
    return "file";
}

export function taskActionLabel(action: string): string {
    switch ((action || "").trim().toLowerCase()) {
        case "text_to_video":
            return "文生视频";
        case "image_to_video":
            return "图生视频";
        case "first_tail_to_video":
            return "首尾帧视频";
        case "reference_to_video":
            return "参考视频";
        case "remix":
            return "视频二创";
        case "text_to_image":
            return "文生图";
        case "image_to_image":
            return "图生图";
        case "music":
        case "lyrics":
        case "text_to_audio":
            return "音频生成";
        default:
            return "生成任务";
    }
}

export function isTaskProcessingStatus(status: string): boolean {
    const upper = (status || "").trim().toUpperCase();
    return upper === "NOT_START" || upper === "SUBMITTED" || upper === "QUEUED" || upper === "IN_PROGRESS";
}

export function formatTaskFailureReason(reason: string): string {
    const trimmed = (reason || "").trim();
    if (!trimmed) return "";
    return humanizeUpstreamError(trimmed);
}

export async function fetchUserTasks(
    baseUrl: string,
    token: string,
    options: {
        page?: number;
        pageSize?: number;
        model?: string;
        mediaType?: string;
        status?: string;
        keyword?: string;
    } = {},
): Promise<UserTaskPage> {
    const page = options.page ?? 1;
    const pageSize = options.pageSize ?? TASK_LIST_PAGE_SIZE;
    const cleanBase = normalizedBaseUrl(baseUrl);
    const res = await axios.get<{
        success: boolean;
        message?: string;
        data?: { items?: UserTaskItem[] | null; total?: number; page?: number; page_size?: number } | null;
    }>(`${cleanBase}/api/task/self`, {
        params: {
            p: page,
            page_size: pageSize,
            ...(options.model ? { model: options.model } : {}),
            ...(options.mediaType ? { media_type: options.mediaType } : {}),
            ...(options.status ? { status: options.status } : {}),
            ...(options.keyword ? { keyword: options.keyword.trim() } : {}),
        },
        headers: { Authorization: `Bearer ${token}` },
        requiresAuth: true,
    });
    const payload = res.data;
    if (!payload.success || !payload.data) throw new Error(payload.message || "获取任务列表失败");
    return {
        items: payload.data.items ?? [],
        total: payload.data.total ?? 0,
        page: payload.data.page ?? page,
        pageSize: payload.data.page_size ?? pageSize,
    };
}

export async function fetchTaskArtifacts(baseUrl: string, token: string, taskId: string): Promise<TaskArtifactsResponse> {
    const cleanBase = normalizedBaseUrl(baseUrl);
    const res = await axios.get<{
        success: boolean;
        message?: string;
        data?: TaskArtifactsResponse | null;
    }>(`${cleanBase}/api/task/${encodeURIComponent(taskId)}/artifacts`, {
        headers: { Authorization: `Bearer ${token}` },
        requiresAuth: true,
    });
    const payload = res.data;
    if (!payload.success || !payload.data) throw new Error(payload.message || "获取任务结果失败");
    return payload.data;
}

export function resolveArtifactFetchUrl(
    baseUrl: string,
    artifact: Pick<TaskArtifactItem, "content_url" | "content_path">,
): string {
    const rawUrl = (artifact.content_url || "").trim();
    const cleanBase = normalizedBaseUrl(baseUrl);
    // 已预签名的直链（例如 COS CDN media.huayou.cloud）直接返回，不改写。
    if (/^https?:\/\//i.test(rawUrl) && !rawUrl.includes("/v1/tasks/")) {
        try {
            const parsed = new URL(rawUrl);
            if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
                return rawUrl;
            }
        } catch {
            // ignore parse failures and continue
        }
    }
    const contentPath = (artifact.content_path || "").trim();
    if (contentPath) {
        return cleanBase ? `${cleanBase}${contentPath.startsWith("/") ? contentPath : `/${contentPath}`}` : contentPath;
    }
    if (rawUrl) {
        try {
            const parsed = new URL(rawUrl);
            if ((parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") && cleanBase) {
                return `${cleanBase}${parsed.pathname}${parsed.search}`;
            }
        } catch {
            // keep rawUrl fallback
        }
        return rawUrl;
    }
    return "";
}

function defaultMimeTypeForKind(kind: TaskMediaType): string {
    switch (kind) {
        case "video":
            return "video/mp4";
        case "image":
            return "image/png";
        case "audio":
            return "audio/mpeg";
        default:
            return "application/octet-stream";
    }
}

export async function resolveTaskPrimaryMedia(
    baseUrl: string,
    token: string,
    task: UserTaskItem,
    signal?: AbortSignal,
): Promise<ResolvedTaskMedia> {
    const kind = taskMediaKind(task.action);
    if (task.media_url) {
        return {
            url: task.media_url,
            kind,
            mimeType: task.media_mime_type || defaultMimeTypeForKind(kind),
            bytes: task.media_bytes,
            objectKey: task.media_object_key,
        };
    }

    const res = await fetchTaskArtifacts(baseUrl, token, task.task_id);
    const artifacts = res.artifacts || [];
    const chosen = artifacts.find((item) => item.type === kind) || artifacts[0];
    const resolvedKind = chosen?.type || kind;
    const mimeType = chosen?.mime_type || defaultMimeTypeForKind(resolvedKind);

    let url = chosen
        ? resolveArtifactFetchUrl(baseUrl, chosen)
        : resolveArtifactFetchUrl(baseUrl, {
              content_url: res.legacy_content_url || "",
              content_path: res.legacy_content_path || "",
          });

    if (!url) throw new Error("暂无可用媒体链接");

    // 还未缓存到 COS 的视频，优先走 ?format=json 触发服务端内网转存 COS 并直接拿到 CDN 签名地址，
    // 让后续预览与批量下载直连边缘节点。
    if (resolvedKind === "video" && url.includes("/v1/tasks/")) {
        const jsonUrl = `${url}${url.includes("?") ? "&" : "?"}format=json`;
        try {
            const bridgeRes = await fetch(withLocalProxy(jsonUrl), { signal });
            if (bridgeRes.ok) {
                const ct = bridgeRes.headers.get("content-type") || "";
                if (ct.includes("application/json")) {
                    const data = (await bridgeRes.json()) as {
                        url?: string;
                        object_key?: string;
                        bytes?: number;
                        mime_type?: string;
                        fallback?: boolean;
                    };
                    if (data?.url && !data.fallback) {
                        return {
                            url: data.url,
                            kind: resolvedKind,
                            mimeType: data.mime_type || mimeType,
                            bytes: data.bytes ?? chosen?.bytes,
                            objectKey: data.object_key,
                        };
                    }
                }
            }
        } catch (err) {
            if (signal?.aborted) throw err;
            // 回落走流式代理地址
        }
    }

    return {
        url,
        kind: resolvedKind,
        mimeType,
        bytes: chosen?.bytes,
    };
}

export async function fetchMediaBlob(url: string, signal?: AbortSignal): Promise<Blob> {
    const response = await fetch(withLocalProxy(url), { signal });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json") || contentType.includes("text/html")) {
        throw new Error("返回内容不是媒体文件");
    }
    const blob = await response.blob();
    if (!blob.size) {
        throw new Error("媒体文件为空");
    }
    return blob;
}

export function extensionFromMimeOrUrl(mimeType: string, url: string, fallbackKind: TaskMediaType): string {
    const lowerMime = (mimeType || "").toLowerCase();
    if (lowerMime.includes("mp4")) return "mp4";
    if (lowerMime.includes("webm")) return "webm";
    if (lowerMime.includes("quicktime")) return "mov";
    if (lowerMime.includes("png")) return "png";
    if (lowerMime.includes("jpeg") || lowerMime.includes("jpg")) return "jpg";
    if (lowerMime.includes("webp")) return "webp";
    if (lowerMime.includes("gif")) return "gif";
    if (lowerMime.includes("mpeg") || lowerMime.includes("mp3")) return "mp3";
    if (lowerMime.includes("wav")) return "wav";
    if (lowerMime.includes("ogg")) return "ogg";
    const pathMatch = (url || "").split("?")[0].match(/\.([a-z0-9]{2,5})$/i);
    if (pathMatch) return pathMatch[1].toLowerCase();
    if (fallbackKind === "video") return "mp4";
    if (fallbackKind === "image") return "png";
    if (fallbackKind === "audio") return "mp3";
    return "bin";
}
