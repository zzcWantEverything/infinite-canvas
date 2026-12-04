import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { App, Button, Checkbox, Empty, Input, Modal, Pagination, Select, Spin, Tag, Tooltip } from "antd";
import dayjs from "dayjs";
import { saveAs } from "file-saver";
import {
    AlertCircle,
    Copy,
    Download,
    FolderPlus,
    Image as ImageIcon,
    Loader2,
    Music2,
    Play,
    RefreshCw,
    Search,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { BatchDownloadModal, type BatchDownloadItem } from "@/components/batch-download-modal";
import { useCopyText } from "@/hooks/use-copy-text";
import { isContentSafetyBlock } from "@/lib/content-safety";
import { formatQuotaYuan } from "@/lib/quota";
import {
    extensionFromMimeOrUrl,
    fetchMediaBlob,
    fetchUserTasks,
    formatTaskFailureReason,
    isTaskProcessingStatus,
    resolveTaskPrimaryMedia,
    TASK_LIST_PAGE_SIZE,
    taskActionLabel,
    taskMediaKind,
    taskModelName,
    type ResolvedTaskMedia,
    type TaskMediaType,
    type UserTaskItem,
} from "@/services/api/tasks";
import {
    catalogVariant,
    fetchModelCatalog,
    listCatalogVariants,
    modelCatalogVersion,
    subscribeModelCatalog,
} from "@/services/api/model-catalog";
import {
    ensureTaskVideoPreview,
    getCachedTaskVideoPreview,
    uploadMediaFile,
} from "@/services/file-storage";
import { uploadImage } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

const POLL_INTERVAL_MS = 8000;
const THUMB_CONCURRENCY = 4;
const VIDEO_THUMB_CONCURRENCY = 2;

function isTaskDownloadable(task: UserTaskItem): boolean {
    return task.status === "SUCCESS" && !task.result_discarded;
}

function sanitizePart(value: string, fallback = "task"): string {
    const cleaned = value.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim();
    return cleaned || fallback;
}

function formatDurationSeconds(startTime: number, endTime: number): string {
    if (!startTime || !endTime || endTime <= startTime) return "-";
    const total = Math.max(0, Math.round(endTime - startTime));
    if (total < 60) return `${total}s`;
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    if (mins < 60) return secs > 0 ? `${mins}m${secs}s` : `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins > 0 ? `${hours}h${remMins}m` : `${hours}h`;
}

function formatTimestamp(ts: number): string {
    if (!ts) return "-";
    return dayjs(ts * 1000).format("YYYY-MM-DD HH:mm:ss");
}

function buildTaskFilename(task: UserTaskItem, index: number, modelDisplay: string, ext: string): string {
    const num = String(index + 1).padStart(2, "0");
    const safeModel = sanitizePart(modelDisplay, taskActionLabel(task.action)).slice(0, 24);
    const tail = sanitizePart(task.task_id.slice(-6), String(task.id));
    return `${num}-${safeModel}-${tail}.${ext}`;
}

export default function TasksPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const copyText = useCopyText();
    const addAsset = useAssetStore((state) => state.addAsset);
    const configBaseUrl = useConfigStore((state) => state.config.baseUrl);
    const sessionBaseUrl = useUserStore((state) => state.session?.baseUrl || "");
    const hasToken = useUserStore((state) => Boolean(state.session?.token));
    const baseUrl = sessionBaseUrl || configBaseUrl || "";

    const catalogVersion = useSyncExternalStore(subscribeModelCatalog, modelCatalogVersion, modelCatalogVersion);

    const [items, setItems] = useState<UserTaskItem[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(TASK_LIST_PAGE_SIZE);
    const [loading, setLoading] = useState(false);

    const [modelFilter, setModelFilter] = useState<string>("");
    const [mediaTypeFilter, setMediaTypeFilter] = useState<string>("");
    const [statusFilter, setStatusFilter] = useState<string>("");
    const [keywordDraft, setKeywordDraft] = useState("");
    const [keyword, setKeyword] = useState("");

    const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
    const [batchDownloadItems, setBatchDownloadItems] = useState<BatchDownloadItem[] | null>(null);
    const [singleDownloadingId, setSingleDownloadingId] = useState<string | null>(null);

    const [previewTask, setPreviewTask] = useState<UserTaskItem | null>(null);
    const [previewMedia, setPreviewMedia] = useState<ResolvedTaskMedia | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewError, setPreviewError] = useState("");
    const [savingAsset, setSavingAsset] = useState(false);

    const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
    const thumbAttemptedRef = useRef<Set<string>>(new Set());

    const [videoThumbUrls, setVideoThumbUrls] = useState<Record<string, string>>({});
    const [videoThumbLoadingIds, setVideoThumbLoadingIds] = useState<Set<string>>(() => new Set());
    const videoThumbUrlsRef = useRef(videoThumbUrls);
    videoThumbUrlsRef.current = videoThumbUrls;
    const videoThumbAttemptedRef = useRef<Set<string>>(new Set());
    const videoThumbQueueRef = useRef<UserTaskItem[]>([]);
    const videoThumbActiveCountRef = useRef(0);
    const videoPageAbortRef = useRef<AbortController | null>(null);
    const videoRowNodesRef = useRef<Map<string, HTMLElement>>(new Map());
    const videoTasksByIdRef = useRef<Map<string, UserTaskItem>>(new Map());
    const videoObserverRef = useRef<IntersectionObserver | null>(null);
    const pumpVideoThumbQueueRef = useRef<(baseUrlNow: string) => void>(() => undefined);

    // Debounce keyword input
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setKeyword(keywordDraft.trim());
            setPage(1);
        }, 300);
        return () => window.clearTimeout(timer);
    }, [keywordDraft]);

    // Ensure model catalog is loaded for readable model names
    useEffect(() => {
        const liveToken = useUserStore.getState().session?.token || "";
        if (!hasToken || !liveToken) return;
        void fetchModelCatalog(baseUrl, liveToken);
    }, [baseUrl, hasToken]);

    const loadTasks = useCallback(
        async (silent = false) => {
            const liveToken = useUserStore.getState().session?.token || "";
            if (!hasToken || !liveToken) return;
            if (!silent) setLoading(true);
            try {
                const res = await fetchUserTasks(baseUrl, liveToken, {
                    page,
                    pageSize,
                    model: modelFilter || undefined,
                    mediaType: mediaTypeFilter || undefined,
                    status: statusFilter || undefined,
                    keyword: keyword || undefined,
                });
                setItems(res.items);
                setTotal(res.total);
            } catch (err) {
                if (!silent) {
                    message.error(err instanceof Error ? err.message : t("tasks.loadFailed"));
                }
            } finally {
                if (!silent) setLoading(false);
            }
        },
        [baseUrl, hasToken, keyword, mediaTypeFilter, message, modelFilter, page, pageSize, statusFilter, t],
    );

    useEffect(() => {
        void loadTasks(false);
    }, [loadTasks]);

    // Clear page-scoped selection when query results change pages or filters
    useEffect(() => {
        setSelectedTaskIds((prev) => {
            if (!prev.size) return prev;
            const visibleDownloadable = new Set(items.filter(isTaskDownloadable).map((item) => item.task_id));
            const next = new Set<string>();
            prev.forEach((id) => {
                if (visibleDownloadable.has(id)) next.add(id);
            });
            return next.size === prev.size ? prev : next;
        });
    }, [items]);

    // Auto-poll when current page contains processing/queued tasks
    const hasProcessingTask = useMemo(() => items.some((item) => isTaskProcessingStatus(item.status)), [items]);
    useEffect(() => {
        if (!hasProcessingTask || !hasToken) return;
        const timer = window.setInterval(() => {
            if (document.visibilityState === "visible") {
                void loadTasks(true);
            }
        }, POLL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [hasProcessingTask, hasToken, loadTasks]);

    // Lazy-load image thumbnails with bounded concurrency (never pre-fetch video streams!)
    useEffect(() => {
        const liveToken = useUserStore.getState().session?.token || "";
        if (!hasToken || !liveToken || !items.length) return;
        const pending = items.filter((task) => {
            if (!isTaskDownloadable(task)) return false;
            if (taskMediaKind(task.action) !== "image") return false;
            if (task.media_url) return false;
            if (thumbAttemptedRef.current.has(task.task_id)) return false;
            return true;
        });
        if (!pending.length) return;

        const controller = new AbortController();
        let cursor = 0;
        const worker = async () => {
            while (!controller.signal.aborted) {
                const idx = cursor++;
                if (idx >= pending.length) return;
                const task = pending[idx];
                thumbAttemptedRef.current.add(task.task_id);
                try {
                    const tokenNow = useUserStore.getState().session?.token || liveToken;
                    const media = await resolveTaskPrimaryMedia(baseUrl, tokenNow, task, controller.signal);
                    if (controller.signal.aborted) {
                        thumbAttemptedRef.current.delete(task.task_id);
                        return;
                    }
                    if (media.url) {
                        setThumbUrls((prev) => (prev[task.task_id] ? prev : { ...prev, [task.task_id]: media.url }));
                    }
                } catch {
                    if (controller.signal.aborted) {
                        thumbAttemptedRef.current.delete(task.task_id);
                    }
                    // ignore individual thumbnail fetch errors
                }
            }
        };
        const count = Math.min(THUMB_CONCURRENCY, pending.length);
        void Promise.all(Array.from({ length: count }, () => worker()));
        return () => {
            controller.abort();
        };
    }, [baseUrl, hasToken, items]);

    const pumpVideoThumbQueue = useCallback((baseUrlNow: string) => {
        const signal = videoPageAbortRef.current?.signal;
        if (!signal || signal.aborted) return;

        while (videoThumbActiveCountRef.current < VIDEO_THUMB_CONCURRENCY && videoThumbQueueRef.current.length > 0 && !signal.aborted) {
            const task = videoThumbQueueRef.current.shift();
            if (!task || videoThumbUrlsRef.current[task.task_id]) continue;

            videoThumbActiveCountRef.current += 1;
            setVideoThumbLoadingIds((prev) => {
                if (prev.has(task.task_id)) return prev;
                const next = new Set(prev);
                next.add(task.task_id);
                return next;
            });

            void (async () => {
                try {
                    const posterUrl = await ensureTaskVideoPreview(
                        task.task_id,
                        async () => {
                            if (task.media_url) return task.media_url;
                            const tokenNow = useUserStore.getState().session?.token || "";
                            if (!tokenNow) return "";
                            const media = await resolveTaskPrimaryMedia(baseUrlNow, tokenNow, task, signal);
                            return media.url;
                        },
                        signal,
                    );
                    if (signal.aborted) {
                        videoThumbAttemptedRef.current.delete(task.task_id);
                        return;
                    }
                    if (posterUrl) {
                        setVideoThumbUrls((prev) => {
                            if (prev[task.task_id] === posterUrl) return prev;
                            const next = { ...prev, [task.task_id]: posterUrl };
                            videoThumbUrlsRef.current = next;
                            return next;
                        });
                    }
                } catch {
                    if (signal.aborted) {
                        videoThumbAttemptedRef.current.delete(task.task_id);
                    }
                } finally {
                    videoThumbActiveCountRef.current = Math.max(0, videoThumbActiveCountRef.current - 1);
                    setVideoThumbLoadingIds((prev) => {
                        if (!prev.has(task.task_id)) return prev;
                        const next = new Set(prev);
                        next.delete(task.task_id);
                        return next;
                    });
                    if (!signal.aborted) {
                        pumpVideoThumbQueueRef.current(baseUrlNow);
                    }
                }
            })();
        }
    }, []);
    pumpVideoThumbQueueRef.current = pumpVideoThumbQueue;

    const enqueueVideoThumb = useCallback(
        (task: UserTaskItem, baseUrlNow: string) => {
            if (!isTaskDownloadable(task) || taskMediaKind(task.action) !== "video") return;
            if (videoThumbUrlsRef.current[task.task_id] || videoThumbAttemptedRef.current.has(task.task_id)) return;
            videoThumbAttemptedRef.current.add(task.task_id);
            if (task.media_url) {
                const firstNonCachedIdx = videoThumbQueueRef.current.findIndex((queued) => !queued.media_url);
                if (firstNonCachedIdx >= 0) {
                    videoThumbQueueRef.current.splice(firstNonCachedIdx, 0, task);
                } else {
                    videoThumbQueueRef.current.push(task);
                }
            } else {
                videoThumbQueueRef.current.push(task);
            }
            pumpVideoThumbQueue(baseUrlNow);
        },
        [pumpVideoThumbQueue],
    );

    const registerVideoThumbNode = useCallback((taskId: string, node: HTMLElement | null) => {
        const prevNode = videoRowNodesRef.current.get(taskId);
        if (prevNode === node) return;
        if (prevNode) {
            videoObserverRef.current?.unobserve(prevNode);
            videoRowNodesRef.current.delete(taskId);
        }
        if (node) {
            node.dataset.taskThumbId = taskId;
            videoRowNodesRef.current.set(taskId, node);
            videoObserverRef.current?.observe(node);
        }
    }, []);

    // Viewport-lazy, bounded-concurrency video first-frame thumbnails (cached locally in IndexedDB)
    useEffect(() => {
        videoPageAbortRef.current?.abort();
        for (const queued of videoThumbQueueRef.current) {
            videoThumbAttemptedRef.current.delete(queued.task_id);
        }
        videoThumbQueueRef.current = [];

        const liveToken = useUserStore.getState().session?.token || "";
        const downloadableVideos = items.filter((task) => isTaskDownloadable(task) && taskMediaKind(task.action) === "video");
        videoTasksByIdRef.current.clear();
        for (const task of downloadableVideos) {
            videoTasksByIdRef.current.set(task.task_id, task);
        }

        if (!hasToken || !liveToken || !downloadableVideos.length) {
            videoObserverRef.current?.disconnect();
            videoObserverRef.current = null;
            return;
        }

        const controller = new AbortController();
        videoPageAbortRef.current = controller;

        void (async () => {
            // Hydrate all IndexedDB-cached video posters on this page immediately with 0 network
            const hydrated: Record<string, string> = {};
            await Promise.all(
                downloadableVideos.map(async (task) => {
                    if (videoThumbUrlsRef.current[task.task_id]) return;
                    const cachedUrl = await getCachedTaskVideoPreview(task.task_id);
                    if (cachedUrl) hydrated[task.task_id] = cachedUrl;
                }),
            );
            if (controller.signal.aborted) return;
            if (Object.keys(hydrated).length > 0) {
                setVideoThumbUrls((prev) => {
                    const next = { ...prev, ...hydrated };
                    videoThumbUrlsRef.current = next;
                    return next;
                });
            }

            if (typeof IntersectionObserver === "undefined") {
                for (const task of downloadableVideos.slice(0, 6)) {
                    enqueueVideoThumb(task, baseUrl);
                }
                return;
            }

            const observer = new IntersectionObserver(
                (entries) => {
                    if (controller.signal.aborted) return;
                    for (const entry of entries) {
                        if (!entry.isIntersecting) continue;
                        const target = entry.target as HTMLElement;
                        const taskId = target.dataset.taskThumbId;
                        if (!taskId) continue;
                        const task = videoTasksByIdRef.current.get(taskId);
                        if (task) enqueueVideoThumb(task, baseUrl);
                        observer.unobserve(target);
                    }
                },
                { rootMargin: "240px 0px", threshold: 0.01 },
            );
            videoObserverRef.current = observer;

            for (const [taskId, node] of videoRowNodesRef.current.entries()) {
                if (videoTasksByIdRef.current.has(taskId) && !videoThumbUrlsRef.current[taskId]) {
                    observer.observe(node);
                }
            }
        })();

        return () => {
            controller.abort();
            videoObserverRef.current?.disconnect();
            videoObserverRef.current = null;
            for (const queued of videoThumbQueueRef.current) {
                videoThumbAttemptedRef.current.delete(queued.task_id);
            }
            videoThumbQueueRef.current = [];
        };
    }, [baseUrl, enqueueVideoThumb, hasToken, items]);

    const modelOptions = useMemo(() => {
        const map = new Map<string, string>();
        for (const variant of listCatalogVariants()) {
            map.set(variant.model, variant.display_name || variant.model);
        }
        for (const task of items) {
            const raw = taskModelName(task);
            if (!raw || map.has(raw)) continue;
            map.set(raw, catalogVariant(raw)?.display_name || raw);
        }
        return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
    }, [items, catalogVersion]);

    const displayModelName = useCallback(
        (rawModel: string) => {
            if (!rawModel) return "-";
            return catalogVariant(rawModel)?.display_name || rawModel;
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [catalogVersion],
    );

    const downloadableItems = useMemo(() => items.filter(isTaskDownloadable), [items]);
    const pageVideoItems = useMemo(
        () => downloadableItems.filter((task) => taskMediaKind(task.action) === "video"),
        [downloadableItems],
    );
    const allSelectedOnPage =
        downloadableItems.length > 0 && downloadableItems.every((task) => selectedTaskIds.has(task.task_id));
    const someSelectedOnPage =
        !allSelectedOnPage && downloadableItems.some((task) => selectedTaskIds.has(task.task_id));

    const toggleSelectAllPage = () => {
        if (allSelectedOnPage) {
            setSelectedTaskIds(new Set());
        } else {
            setSelectedTaskIds(new Set(downloadableItems.map((task) => task.task_id)));
        }
    };

    const toggleSelectTask = (taskId: string) => {
        setSelectedTaskIds((prev) => {
            const next = new Set(prev);
            if (next.has(taskId)) next.delete(taskId);
            else next.add(taskId);
            return next;
        });
    };

    const openBatchDownloadForTasks = useCallback(
        (targetTasks: UserTaskItem[], customArchiveName?: string) => {
            if (!targetTasks.length) {
                message.info(t("tasks.noResultAvailable"));
                return;
            }
            const downloadItems: BatchDownloadItem[] = targetTasks.map((task, index) => {
                const kind: TaskMediaType = taskMediaKind(task.action);
                const modelLabel = displayModelName(taskModelName(task));
                const defaultExt = kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png";
                return {
                    id: task.task_id,
                    kind,
                    filename: buildTaskFilename(task, index, modelLabel, defaultExt),
                    resolveBlob: async (signal) => {
                        const tokenNow = useUserStore.getState().session?.token || "";
                        const media = await resolveTaskPrimaryMedia(baseUrl, tokenNow, task, signal);
                        const blob = await fetchMediaBlob(media.url, signal);
                        const ext = extensionFromMimeOrUrl(blob.type || media.mimeType, media.url, media.kind);
                        return {
                            blob,
                            filename: buildTaskFilename(task, index, modelLabel, ext),
                        };
                    },
                };
            });
            setBatchDownloadItems(downloadItems);
            if (customArchiveName) {
                archiveTitleRef.current = customArchiveName;
            } else {
                archiveTitleRef.current = "";
            }
        },
        [baseUrl, displayModelName, message, t],
    );

    const archiveTitleRef = useRef<string>("");

    const handleDownloadSelected = () => {
        const selected = downloadableItems.filter((task) => selectedTaskIds.has(task.task_id));
        openBatchDownloadForTasks(selected, `画柚任务导出-${selected.length}项`);
    };

    const handleDownloadPageVideos = () => {
        openBatchDownloadForTasks(pageVideoItems, `画柚视频批量导出-${pageVideoItems.length}个`);
    };

    const handleSingleDownload = async (task: UserTaskItem) => {
        const tokenNow = useUserStore.getState().session?.token || "";
        if (!tokenNow) return;
        setSingleDownloadingId(task.task_id);
        try {
            const media = await resolveTaskPrimaryMedia(baseUrl, tokenNow, task);
            const blob = await fetchMediaBlob(media.url);
            const modelLabel = displayModelName(taskModelName(task));
            const ext = extensionFromMimeOrUrl(blob.type || media.mimeType, media.url, media.kind);
            const idx = Math.max(0, items.findIndex((entry) => entry.task_id === task.task_id));
            saveAs(blob, buildTaskFilename(task, idx, modelLabel, ext));
        } catch (err) {
            message.error(err instanceof Error ? err.message : t("tasks.downloadSingleFailed"));
        } finally {
            setSingleDownloadingId(null);
        }
    };

    const openPreviewModal = async (task: UserTaskItem) => {
        setPreviewTask(task);
        setPreviewMedia(null);
        setPreviewError("");
        const tokenNow = useUserStore.getState().session?.token || "";
        if (!tokenNow) return;
        setPreviewLoading(true);
        try {
            const resolved = await resolveTaskPrimaryMedia(baseUrl, tokenNow, task);
            setPreviewMedia(resolved);
        } catch (err) {
            setPreviewError(err instanceof Error ? err.message : t("tasks.noResultAvailable"));
        } finally {
            setPreviewLoading(false);
        }
    };

    const handleSavePreviewToAsset = async () => {
        if (!previewTask || !previewMedia || savingAsset) return;
        setSavingAsset(true);
        try {
            const modelLabel = displayModelName(taskModelName(previewTask));
            const title = (previewTask.properties?.input || "").slice(0, 24) || `${taskActionLabel(previewTask.action)} · ${modelLabel}`;
            if (previewMedia.kind === "video") {
                if (previewMedia.objectKey) {
                    addAsset({
                        kind: "video",
                        title,
                        coverUrl: "",
                        tags: [],
                        source: "Tasks",
                        data: {
                            url: previewMedia.url,
                            storageKey: previewMedia.objectKey,
                            width: 0,
                            height: 0,
                            bytes: previewMedia.bytes || 0,
                            mimeType: previewMedia.mimeType || "video/mp4",
                        },
                        metadata: { source: "tasks", taskId: previewTask.task_id, model: taskModelName(previewTask) },
                    });
                } else {
                    const blob = await fetchMediaBlob(previewMedia.url);
                    const stored = await uploadMediaFile(blob, "video");
                    addAsset({
                        kind: "video",
                        title,
                        coverUrl: "",
                        tags: [],
                        source: "Tasks",
                        data: {
                            url: stored.url,
                            storageKey: stored.storageKey,
                            width: stored.width || 0,
                            height: stored.height || 0,
                            bytes: stored.bytes,
                            mimeType: stored.mimeType,
                        },
                        metadata: { source: "tasks", taskId: previewTask.task_id, model: taskModelName(previewTask) },
                    });
                }
                message.success(t("common.addedToAssets"));
            } else if (previewMedia.kind === "image") {
                const blob = await fetchMediaBlob(previewMedia.url);
                const stored = await uploadImage(blob);
                addAsset({
                    kind: "image",
                    title,
                    coverUrl: stored.url,
                    tags: [],
                    source: "Tasks",
                    data: {
                        dataUrl: stored.url,
                        storageKey: stored.storageKey,
                        width: stored.width,
                        height: stored.height,
                        bytes: stored.bytes,
                        mimeType: stored.mimeType,
                    },
                    metadata: { source: "tasks", taskId: previewTask.task_id, model: taskModelName(previewTask) },
                });
                message.success(t("common.addedToAssets"));
            }
        } catch (err) {
            message.error(err instanceof Error ? err.message : t("tasks.saveAssetFailed"));
        } finally {
            setSavingAsset(false);
        }
    };

    return (
        <main className="thin-scrollbar h-full overflow-y-auto bg-transparent">
            <div className="mx-auto w-full max-w-[1440px] px-4 pb-16 pt-4 sm:px-6">
                {/* 顶部标题 + 筛选栏（参考图一结构） */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <h1 className="m-0 text-xl font-semibold tracking-tight text-stone-950 dark:text-stone-100">
                            {t("tasks.title")}
                        </h1>
                        <span className="rounded-full bg-stone-200/70 px-2.5 py-0.5 text-xs text-stone-600 dark:bg-stone-800 dark:text-stone-400">
                            {t("tasks.total", { count: total })}
                        </span>
                        <Button
                            size="small"
                            icon={<RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />}
                            onClick={() => void loadTasks(false)}
                        >
                            {t("tasks.refresh")}
                        </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <Select
                            allowClear
                            showSearch
                            optionFilterProp="label"
                            placeholder={t("tasks.filterModelPlaceholder")}
                            className="w-44"
                            value={modelFilter || undefined}
                            options={modelOptions}
                            onChange={(val) => {
                                setModelFilter(val || "");
                                setPage(1);
                            }}
                        />
                        <Input
                            allowClear
                            prefix={<Search className="size-3.5 text-stone-400" />}
                            placeholder={t("tasks.searchPlaceholder")}
                            className="w-52"
                            value={keywordDraft}
                            onChange={(e) => setKeywordDraft(e.target.value)}
                            onPressEnter={() => {
                                setKeyword(keywordDraft.trim());
                                setPage(1);
                            }}
                        />
                        <Select
                            className="w-36"
                            value={mediaTypeFilter}
                            onChange={(val) => {
                                setMediaTypeFilter(val);
                                setPage(1);
                            }}
                            options={[
                                { value: "", label: t("tasks.allTypes") },
                                { value: "video", label: t("tasks.typeVideo") },
                                { value: "image", label: t("tasks.typeImage") },
                                { value: "audio", label: t("tasks.typeAudio") },
                            ]}
                        />
                        <Select
                            className="w-32"
                            value={statusFilter}
                            onChange={(val) => {
                                setStatusFilter(val);
                                setPage(1);
                            }}
                            options={[
                                { value: "", label: t("tasks.allStatuses") },
                                { value: "SUCCESS", label: t("tasks.statusSuccess") },
                                { value: "PROCESSING", label: t("tasks.statusProcessing") },
                                { value: "FAILURE", label: t("tasks.statusFailed") },
                            ]}
                        />
                    </div>
                </div>

                {/* 多选与批量下载工具条 */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-background px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-stone-800">
                    <div className="flex flex-wrap items-center gap-3">
                        <Checkbox
                            checked={allSelectedOnPage}
                            indeterminate={someSelectedOnPage}
                            disabled={!downloadableItems.length}
                            onChange={toggleSelectAllPage}
                        >
                            <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
                                {t("tasks.selectAllDownloadable", { count: downloadableItems.length })}
                            </span>
                        </Checkbox>
                        {selectedTaskIds.size > 0 ? (
                            <>
                                <span className="h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                                <span className="text-xs font-medium text-stone-900 dark:text-stone-100">
                                    {t("tasks.selectedCount", { count: selectedTaskIds.size })}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setSelectedTaskIds(new Set())}
                                    className="cursor-pointer text-xs text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline dark:text-stone-400 dark:hover:text-stone-100"
                                >
                                    {t("tasks.clearSelection")}
                                </button>
                            </>
                        ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {pageVideoItems.length > 0 ? (
                            <Button
                                size="small"
                                icon={<Download className="size-3.5" />}
                                onClick={handleDownloadPageVideos}
                            >
                                {t("tasks.batchDownloadPageVideos", { count: pageVideoItems.length })}
                            </Button>
                        ) : null}
                        <Button
                            type="primary"
                            size="small"
                            icon={<Download className="size-3.5" />}
                            disabled={!selectedTaskIds.size}
                            onClick={handleDownloadSelected}
                        >
                            {t("tasks.batchDownload", { count: selectedTaskIds.size })}
                        </Button>
                    </div>
                </div>

                {/* 任务列表表格 */}
                <div className="mt-3 overflow-hidden rounded-2xl border border-stone-200/80 bg-background shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-stone-800">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[1000px] border-collapse text-left text-sm">
                            <thead>
                                <tr className="border-b border-stone-200/80 bg-stone-100/70 text-xs font-medium text-stone-500 dark:border-stone-800 dark:bg-stone-900/60 dark:text-stone-400">
                                    <th className="w-11 py-3 pl-4 pr-2" />
                                    <th className="px-3 py-3">{t("tasks.colTask")}</th>
                                    <th className="w-48 px-3 py-3">{t("tasks.colModel")}</th>
                                    <th className="w-56 px-3 py-3">{t("tasks.colTaskId")}</th>
                                    <th className="w-24 px-3 py-3">{t("tasks.colStatus")}</th>
                                    <th className="w-24 px-3 py-3">{t("tasks.colCost")}</th>
                                    <th className="w-24 px-3 py-3">{t("tasks.colDuration")}</th>
                                    <th className="w-44 px-3 py-3">{t("tasks.colSubmittedAt")}</th>
                                    <th className="w-36 px-4 py-3 text-right">{t("tasks.colActions")}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800">
                                {loading && !items.length ? (
                                    <tr>
                                        <td colSpan={9} className="py-16 text-center">
                                            <Spin />
                                        </td>
                                    </tr>
                                ) : !items.length ? (
                                    <tr>
                                        <td colSpan={9} className="py-16 text-center">
                                            <Empty description={t("tasks.empty")} />
                                        </td>
                                    </tr>
                                ) : (
                                    items.map((task) => {
                                        const downloadable = isTaskDownloadable(task);
                                        const checked = selectedTaskIds.has(task.task_id);
                                        const kind = taskMediaKind(task.action);
                                        const modelRaw = taskModelName(task);
                                        const modelName = displayModelName(modelRaw);
                                        const thumb =
                                            kind === "video"
                                                ? videoThumbUrls[task.task_id] || ""
                                                : kind === "image"
                                                  ? task.media_url || thumbUrls[task.task_id] || ""
                                                  : "";
                                        const failText = formatTaskFailureReason(task.fail_reason);
                                        const promptPreview = (task.properties?.input || "").trim();

                                        return (
                                            <tr
                                                key={task.task_id}
                                                className={`transition-colors ${
                                                    checked
                                                        ? "bg-blue-50/40 dark:bg-blue-950/20"
                                                        : "hover:bg-stone-50/80 dark:hover:bg-stone-900/40"
                                                }`}
                                            >
                                                <td className="py-3.5 pl-4 pr-2 align-middle">
                                                    <Checkbox
                                                        disabled={!downloadable}
                                                        checked={checked}
                                                        onChange={() => toggleSelectTask(task.task_id)}
                                                    />
                                                </td>
                                                <td className="px-3 py-3 align-middle">
                                                    <div className="flex items-center gap-3.5">
                                                        <TaskThumbnail
                                                            kind={kind}
                                                            status={task.status}
                                                            thumbUrl={thumb}
                                                            loadingThumb={kind === "video" && downloadable && videoThumbLoadingIds.has(task.task_id)}
                                                            canPreview={downloadable}
                                                            containerRef={
                                                                kind === "video" && downloadable
                                                                    ? (node) => registerVideoThumbNode(task.task_id, node)
                                                                    : undefined
                                                            }
                                                            onClick={() => downloadable && void openPreviewModal(task)}
                                                        />
                                                        <div className="min-w-0 max-w-[300px]">
                                                            <div className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                                                                {taskActionLabel(task.action)}
                                                            </div>
                                                            {task.status === "FAILURE" ? (
                                                                <Tooltip title={failText || t("tasks.statusFailed")} placement="topLeft">
                                                                    <div
                                                                        className={`mt-0.5 line-clamp-2 text-xs leading-relaxed ${
                                                                            isContentSafetyBlock(failText)
                                                                                ? "text-amber-600 dark:text-amber-400"
                                                                                : "text-rose-600 dark:text-rose-400"
                                                                        }`}
                                                                    >
                                                                        {failText || t("tasks.statusFailed")}
                                                                    </div>
                                                                </Tooltip>
                                                            ) : (
                                                                <div className="mt-0.5 truncate text-xs text-stone-500 dark:text-stone-400">
                                                                    {task.status === "SUCCESS"
                                                                        ? promptPreview || t("tasks.generatedResult")
                                                                        : `${t("tasks.generating")}${task.progress ? ` · ${task.progress}` : ""}`}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-3 py-3.5 align-middle">
                                                    <Tooltip title={modelName}>
                                                        <span className="block max-w-[180px] truncate text-xs font-medium text-stone-700 dark:text-stone-300">
                                                            {modelName}
                                                        </span>
                                                    </Tooltip>
                                                </td>
                                                <td className="px-3 py-3.5 align-middle">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="max-w-[175px] truncate font-mono text-xs text-stone-600 dark:text-stone-400">
                                                            {task.task_id}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => copyText(task.task_id, t("tasks.taskIdCopied"))}
                                                            aria-label={t("common.copy")}
                                                            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-stone-400 transition hover:bg-stone-100 hover:text-stone-800 dark:hover:bg-stone-800 dark:hover:text-stone-200"
                                                        >
                                                            <Copy className="size-3" />
                                                        </button>
                                                    </div>
                                                </td>
                                                <td className="px-3 py-3.5 align-middle">
                                                    <TaskStatusTag status={task.status} />
                                                </td>
                                                <td className="px-3 py-3.5 align-middle text-xs tabular-nums text-stone-700 dark:text-stone-300">
                                                    {task.status === "FAILURE" && task.quota === 0 ? "¥0.00" : formatQuotaYuan(task.quota)}
                                                </td>
                                                <td className="px-3 py-3.5 align-middle text-xs tabular-nums text-stone-600 dark:text-stone-400">
                                                    {formatDurationSeconds(task.submit_time, task.finish_time)}
                                                </td>
                                                <td className="px-3 py-3.5 align-middle text-xs tabular-nums text-stone-600 dark:text-stone-400">
                                                    {formatTimestamp(task.submit_time || task.created_at)}
                                                </td>
                                                <td className="px-4 py-3.5 text-right align-middle">
                                                    {downloadable ? (
                                                        <div className="inline-flex items-center gap-1.5">
                                                            <Button size="small" onClick={() => void openPreviewModal(task)}>
                                                                {t("tasks.viewResult")}
                                                            </Button>
                                                            <Tooltip title={t("tasks.downloadOriginal")}>
                                                                <Button
                                                                    size="small"
                                                                    icon={<Download className="size-3.5" />}
                                                                    loading={singleDownloadingId === task.task_id}
                                                                    onClick={() => void handleSingleDownload(task)}
                                                                />
                                                            </Tooltip>
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-stone-400 dark:text-stone-600">-</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {total > 0 ? (
                        <div className="flex items-center justify-end border-t border-stone-200/70 px-4 py-3 dark:border-stone-800">
                            <Pagination
                                current={page}
                                pageSize={pageSize}
                                total={total}
                                showSizeChanger
                                pageSizeOptions={["20", "50", "100"]}
                                showTotal={(count) => t("tasks.total", { count })}
                                onChange={(nextPage, nextSize) => {
                                    setPage(nextSize !== pageSize ? 1 : nextPage);
                                    setPageSize(nextSize);
                                }}
                            />
                        </div>
                    ) : null}
                </div>
            </div>

            <Modal
                title={t("tasks.previewTitle")}
                open={Boolean(previewTask)}
                onCancel={() => setPreviewTask(null)}
                width={840}
                centered
                footer={
                    previewTask && previewMedia ? (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="text-xs text-stone-500 dark:text-stone-400">
                                {displayModelName(taskModelName(previewTask))} · {previewTask.task_id}
                            </span>
                            <div className="flex items-center gap-2">
                                {previewMedia.kind === "video" || previewMedia.kind === "image" ? (
                                    <Button
                                        icon={<FolderPlus className="size-3.5" />}
                                        loading={savingAsset}
                                        onClick={() => void handleSavePreviewToAsset()}
                                    >
                                        {t("tasks.saveToAssets")}
                                    </Button>
                                ) : null}
                                <Button
                                    type="primary"
                                    icon={<Download className="size-3.5" />}
                                    loading={singleDownloadingId === previewTask.task_id}
                                    onClick={() => void handleSingleDownload(previewTask)}
                                >
                                    {t("tasks.downloadOriginal")}
                                </Button>
                            </div>
                        </div>
                    ) : null
                }
            >
                {previewLoading ? (
                    <div className="flex h-64 items-center justify-center">
                        <Spin />
                    </div>
                ) : previewError ? (
                    <div className="flex h-52 flex-col items-center justify-center gap-2 text-sm text-red-500">
                        <AlertCircle className="size-6" />
                        <span>{previewError}</span>
                    </div>
                ) : previewMedia ? (
                    <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-xl bg-stone-950/95">
                        {previewMedia.kind === "video" ? (
                            <video
                                src={previewMedia.url}
                                controls
                                autoPlay
                                className="max-h-[70vh] w-full object-contain"
                            />
                        ) : previewMedia.kind === "audio" ? (
                            <div className="w-full p-8">
                                <audio src={previewMedia.url} controls className="w-full" />
                            </div>
                        ) : (
                            <img
                                src={previewMedia.url}
                                alt={previewTask?.task_id || ""}
                                className="max-h-[70vh] w-full object-contain"
                            />
                        )}
                    </div>
                ) : null}
            </Modal>

            <BatchDownloadModal
                open={Boolean(batchDownloadItems)}
                items={batchDownloadItems || []}
                archiveName={archiveTitleRef.current || undefined}
                onClose={() => setBatchDownloadItems(null)}
            />
        </main>
    );
}

function TaskThumbnail({
    kind,
    status,
    thumbUrl,
    loadingThumb = false,
    canPreview,
    containerRef,
    onClick,
}: {
    kind: TaskMediaType;
    status: string;
    thumbUrl: string;
    loadingThumb?: boolean;
    canPreview: boolean;
    containerRef?: (node: HTMLButtonElement | null) => void;
    onClick: () => void;
}) {
    if (status === "FAILURE") {
        return (
            <div className="grid h-[80px] w-[142px] shrink-0 place-items-center rounded-xl border border-red-200/70 bg-red-50/70 text-red-400 dark:border-red-900/40 dark:bg-red-950/20">
                <AlertCircle className="size-5" />
            </div>
        );
    }
    if (isTaskProcessingStatus(status)) {
        return (
            <div className="grid h-[80px] w-[142px] shrink-0 place-items-center rounded-xl border border-stone-200/80 bg-stone-100/80 text-stone-400 dark:border-stone-800 dark:bg-stone-900">
                <Loader2 className="size-5 animate-spin" />
            </div>
        );
    }
    if (kind === "video") {
        return (
            <button
                ref={containerRef}
                type="button"
                disabled={!canPreview}
                onClick={onClick}
                className="group relative flex h-[80px] w-[142px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-stone-200/80 bg-stone-900 text-white transition hover:opacity-95 disabled:cursor-default dark:border-stone-700"
            >
                {thumbUrl ? (
                    <>
                        <img
                            src={thumbUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover object-[50%_30%] transition duration-300 group-hover:scale-[1.03]"
                        />
                        <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/35 via-black/10 to-transparent" />
                        <span className="relative z-10 grid size-8 place-items-center rounded-full bg-black/50 text-white ring-1 ring-white/30 backdrop-blur-[2px] transition group-hover:scale-110 group-hover:bg-black/65">
                            <Play className="size-3.5 fill-white pl-0.5" />
                        </span>
                    </>
                ) : (
                    <>
                        {loadingThumb ? (
                            <span className="pointer-events-none absolute inset-0 animate-pulse bg-white/5" />
                        ) : null}
                        <span className="relative z-10 grid size-8 place-items-center rounded-full bg-white/20 backdrop-blur-sm transition group-hover:scale-105">
                            <Play className="size-3.5 fill-white pl-0.5" />
                        </span>
                    </>
                )}
            </button>
        );
    }
    if (kind === "audio") {
        return (
            <button
                type="button"
                disabled={!canPreview}
                onClick={onClick}
                className="grid h-[80px] w-[142px] shrink-0 cursor-pointer place-items-center rounded-xl border border-stone-200/80 bg-stone-100 text-stone-600 transition hover:bg-stone-200/70 disabled:cursor-default dark:border-stone-800 dark:bg-stone-900 dark:text-stone-300"
            >
                <Music2 className="size-5" />
            </button>
        );
    }
    return (
        <button
            type="button"
            disabled={!canPreview}
            onClick={onClick}
            className="grid h-[80px] w-[142px] shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border border-stone-200/80 bg-stone-100 text-stone-400 transition hover:opacity-90 disabled:cursor-default dark:border-stone-800 dark:bg-stone-900"
        >
            {thumbUrl ? (
                <img src={thumbUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover object-[50%_30%]" />
            ) : (
                <ImageIcon className="size-5 opacity-60" />
            )}
        </button>
    );
}

function TaskStatusTag({ status }: { status: string }) {
    const { t } = useTranslation();
    const upper = (status || "").toUpperCase();
    if (upper === "SUCCESS") {
        return (
            <Tag color="green" className="m-0 rounded-full px-2.5 text-xs">
                {t("tasks.statusSuccess")}
            </Tag>
        );
    }
    if (upper === "FAILURE") {
        return (
            <Tag color="red" className="m-0 rounded-full px-2.5 text-xs">
                {t("tasks.statusFailed")}
            </Tag>
        );
    }
    if (upper === "IN_PROGRESS") {
        return (
            <Tag color="processing" className="m-0 rounded-full px-2.5 text-xs">
                {t("tasks.statusProcessing")}
            </Tag>
        );
    }
    return (
        <Tag color="gold" className="m-0 rounded-full px-2.5 text-xs">
            {t("tasks.statusQueued")}
        </Tag>
    );
}
