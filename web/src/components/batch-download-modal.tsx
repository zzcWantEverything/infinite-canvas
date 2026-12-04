import { useEffect, useMemo, useRef, useState } from "react";
import { App, Modal, Tooltip } from "antd";
import { saveAs } from "file-saver";
import { Download, FolderDown, Loader2, Package, RotateCcw, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { createZip } from "@/lib/zip";

export type BatchDownloadMediaKind = "video" | "image" | "audio" | "file";

export type BatchDownloadItem = {
    id: string;
    filename: string;
    kind: BatchDownloadMediaKind;
    resolveBlob: (signal: AbortSignal) => Promise<{ blob: Blob; filename?: string }>;
};

type DownloadStrategy = "zip" | "folder" | "sequential";
type ItemStatus = "waiting" | "downloading" | "done" | "error";

type RowState = {
    status: ItemStatus;
    filename: string;
    error?: string;
};

type DirectoryPickerWindow = Window & {
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
};

const MAX_FETCH_CONCURRENCY = 3;
const SEQUENTIAL_SAVE_DELAY_MS = 250;

function sanitizeFilename(name: string, fallback = "file"): string {
    const cleaned = name.replace(/[\\/:*?"<>|]/g, "_").trim();
    return cleaned || fallback;
}

function makeUniqueFilename(rawName: string, used: Set<string>): string {
    const safe = sanitizeFilename(rawName);
    const dot = safe.lastIndexOf(".");
    const base = dot > 0 ? safe.slice(0, dot) : safe;
    const ext = dot > 0 ? safe.slice(dot) : "";
    let candidate = `${base}${ext}`;
    for (let i = 2; used.has(candidate); i += 1) {
        candidate = `${base}-${i}${ext}`;
    }
    used.add(candidate);
    return candidate;
}

async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    signal: AbortSignal,
    worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
    let cursor = 0;
    const runner = async () => {
        while (!signal.aborted) {
            const index = cursor++;
            if (index >= items.length) return;
            await worker(items[index], index);
        }
    };
    const count = Math.max(1, Math.min(concurrency, items.length));
    await Promise.all(Array.from({ length: count }, () => runner()));
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (signal.aborted) {
            resolve();
            return;
        }
        const timer = window.setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            window.clearTimeout(timer);
            resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

export function BatchDownloadModal({
    open,
    items,
    archiveName,
    onClose,
}: {
    open: boolean;
    items: BatchDownloadItem[];
    archiveName?: string;
    onClose: () => void;
}) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const [rowStates, setRowStates] = useState<Record<string, RowState>>({});
    const [activeStrategy, setActiveStrategy] = useState<DownloadStrategy | null>(null);
    const [lastStrategy, setLastStrategy] = useState<DownloadStrategy>("zip");
    const abortRef = useRef<AbortController | null>(null);
    const blobsCacheRef = useRef<Map<string, { blob: Blob; filename: string }>>(new Map());

    const folderSupported = useMemo(
        () => typeof window !== "undefined" && typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function",
        [],
    );

    const itemSignature = useMemo(() => items.map((item) => item.id).join("|"), [items]);

    useEffect(() => {
        if (!open) {
            abortRef.current?.abort();
            abortRef.current = null;
            setActiveStrategy(null);
            return;
        }
        const initial: Record<string, RowState> = {};
        for (const item of items) {
            initial[item.id] = { status: "waiting", filename: item.filename };
        }
        setRowStates(initial);
        blobsCacheRef.current = new Map();
    }, [open, itemSignature]);

    useEffect(() => {
        return () => {
            abortRef.current?.abort();
        };
    }, []);

    const summaryStats = useMemo(() => {
        let done = 0;
        let downloading = 0;
        let failed = 0;
        for (const item of items) {
            const st = rowStates[item.id]?.status || "waiting";
            if (st === "done") done += 1;
            else if (st === "downloading") downloading += 1;
            else if (st === "error") failed += 1;
        }
        const finished = done + failed;
        return {
            done,
            downloading,
            failed,
            finished,
            total: items.length,
            percent: items.length ? Math.round((finished / items.length) * 100) : 0,
        };
    }, [items, rowStates]);

    const titleText = useMemo(() => {
        if (!items.length) return t("batchDownload.titleMixed", { count: 0 });
        const allVideos = items.every((item) => item.kind === "video");
        if (allVideos) return t("batchDownload.titleVideos", { count: items.length });
        const allImages = items.every((item) => item.kind === "image");
        if (allImages) return t("batchDownload.titleImages", { count: items.length });
        return t("batchDownload.titleMixed", { count: items.length });
    }, [items, t]);

    const subtitleText = useMemo(() => {
        const allVideos = items.length > 0 && items.every((item) => item.kind === "video");
        return t(allVideos ? "batchDownload.subtitleVideos" : "batchDownload.subtitleMixed");
    }, [items, t]);

    const patchRow = (id: string, patch: Partial<RowState>) => {
        setRowStates((prev) => ({
            ...prev,
            [id]: { ...(prev[id] || { status: "waiting", filename: "" }), ...patch },
        }));
    };

    const handleCancelRun = () => {
        abortRef.current?.abort();
    };

    const handleCloseModal = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setActiveStrategy(null);
        onClose();
    };

    const runDownload = async (strategy: DownloadStrategy, onlyFailed = false) => {
        if (activeStrategy || !items.length) return;

        const targets = onlyFailed
            ? items.filter((item) => rowStates[item.id]?.status === "error")
            : items;
        if (!targets.length) return;

        let dirHandle: FileSystemDirectoryHandle | null = null;
        if (strategy === "folder") {
            const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
            if (!picker) return;
            try {
                dirHandle = await picker({ mode: "readwrite" });
            } catch (err) {
                if (err instanceof DOMException && err.name === "AbortError") return;
                message.error(err instanceof Error ? err.message : t("batchDownload.allFailed"));
                return;
            }
        }

        const controller = new AbortController();
        abortRef.current = controller;
        setLastStrategy(strategy);
        setActiveStrategy(strategy);

        // 重置将要执行的条目状态
        setRowStates((prev) => {
            const next = { ...prev };
            for (const item of targets) {
                next[item.id] = { status: "waiting", filename: item.filename };
            }
            return next;
        });

        const usedNames = new Set<string>();

        let successCount = 0;
        let failCount = 0;

        try {
            if (strategy === "zip") {
                const zipEntries: { name: string; data: Blob }[] = [];
                // 先按原列表顺序分配名称，再并发填充，保证重名后缀稳定。
                const resolvedMap = new Map<string, { blob: Blob; name: string }>();

                // 若只是重试失败项，把之前成功且已缓存的文件也一起打进 ZIP。
                if (onlyFailed) {
                    for (const item of items) {
                        const cached = blobsCacheRef.current.get(item.id);
                        if (cached && rowStates[item.id]?.status === "done") {
                            resolvedMap.set(item.id, { blob: cached.blob, name: cached.filename });
                        }
                    }
                }

                await runWithConcurrency(targets, MAX_FETCH_CONCURRENCY, controller.signal, async (item) => {
                    if (controller.signal.aborted) return;
                    patchRow(item.id, { status: "downloading", error: undefined });
                    try {
                        const res = await item.resolveBlob(controller.signal);
                        if (controller.signal.aborted) return;
                        const finalName = sanitizeFilename(res.filename || item.filename);
                        blobsCacheRef.current.set(item.id, { blob: res.blob, filename: finalName });
                        resolvedMap.set(item.id, { blob: res.blob, name: finalName });
                        patchRow(item.id, { status: "done", filename: finalName });
                        successCount += 1;
                    } catch (err) {
                        if (controller.signal.aborted) return;
                        const errorText = err instanceof Error ? err.message : t("batchDownload.statusFailed");
                        patchRow(item.id, { status: "error", error: errorText });
                        failCount += 1;
                    }
                });

                if (controller.signal.aborted) {
                    message.info(t("batchDownload.canceled"));
                    return;
                }

                for (const item of items) {
                    const entry = resolvedMap.get(item.id);
                    if (!entry) continue;
                    const unique = makeUniqueFilename(entry.name, usedNames);
                    patchRow(item.id, { filename: unique });
                    zipEntries.push({ name: unique, data: entry.blob });
                }

                if (!zipEntries.length) {
                    message.error(t("batchDownload.allFailed"));
                    return;
                }

                const zipBlob = await createZip(zipEntries);
                const baseArchive = sanitizeFilename(archiveName || t("batchDownload.archiveBaseName"));
                saveAs(zipBlob, `${baseArchive}.zip`);
                if (failCount > 0) {
                    message.warning(t("batchDownload.partialDone", { done: zipEntries.length, failed: failCount }));
                } else {
                    message.success(t("batchDownload.zipDone", { count: zipEntries.length }));
                }
            } else if (strategy === "folder" && dirHandle) {
                await runWithConcurrency(targets, MAX_FETCH_CONCURRENCY, controller.signal, async (item) => {
                    if (controller.signal.aborted) return;
                    patchRow(item.id, { status: "downloading", error: undefined });
                    try {
                        const res = await item.resolveBlob(controller.signal);
                        if (controller.signal.aborted) return;
                        const targetName = makeUniqueFilename(res.filename || item.filename, usedNames);
                        patchRow(item.id, { filename: targetName });
                        const fileHandle = await dirHandle.getFileHandle(targetName, { create: true });
                        const writable = await fileHandle.createWritable();
                        try {
                            await writable.write(res.blob);
                        } finally {
                            await writable.close();
                        }
                        patchRow(item.id, { status: "done", filename: targetName });
                        successCount += 1;
                    } catch (err) {
                        if (controller.signal.aborted) return;
                        const errorText = err instanceof Error ? err.message : t("batchDownload.statusFailed");
                        patchRow(item.id, { status: "error", error: errorText });
                        failCount += 1;
                    }
                });

                if (controller.signal.aborted) {
                    message.info(t("batchDownload.canceled"));
                } else if (!successCount) {
                    message.error(t("batchDownload.allFailed"));
                } else if (failCount > 0) {
                    message.warning(t("batchDownload.partialDone", { done: successCount, failed: failCount }));
                } else {
                    message.success(t("batchDownload.folderDone", { count: successCount }));
                }
            } else {
                for (let index = 0; index < targets.length; index += 1) {
                    if (controller.signal.aborted) break;
                    const item = targets[index];
                    patchRow(item.id, { status: "downloading", error: undefined });
                    try {
                        const res = await item.resolveBlob(controller.signal);
                        if (controller.signal.aborted) break;
                        const unique = makeUniqueFilename(res.filename || item.filename, usedNames);
                        saveAs(res.blob, unique);
                        patchRow(item.id, { status: "done", filename: unique });
                        successCount += 1;
                    } catch (err) {
                        if (controller.signal.aborted) break;
                        const errorText = err instanceof Error ? err.message : t("batchDownload.statusFailed");
                        patchRow(item.id, { status: "error", error: errorText });
                        failCount += 1;
                    }
                    if (index < targets.length - 1 && !controller.signal.aborted) {
                        await sleep(SEQUENTIAL_SAVE_DELAY_MS, controller.signal);
                    }
                }

                if (controller.signal.aborted) {
                    message.info(t("batchDownload.canceled"));
                } else if (!successCount) {
                    message.error(t("batchDownload.allFailed"));
                } else if (failCount > 0) {
                    message.warning(t("batchDownload.partialDone", { done: successCount, failed: failCount }));
                } else {
                    message.success(t("batchDownload.sequentialDone", { count: successCount }));
                }
            }
        } finally {
            abortRef.current = null;
            setActiveStrategy(null);
        }
    };

    const isRunning = activeStrategy !== null;
    const showProgress = isRunning || summaryStats.finished > 0;

    return (
        <Modal
            open={open}
            onCancel={handleCloseModal}
            footer={null}
            closable={false}
            centered
            width={500}
            styles={{
                body: { padding: 0 },
            }}
        >
            <div className="bg-background p-5 text-foreground">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-baseline gap-2">
                        <h3 className="m-0 text-base font-semibold tracking-tight text-stone-950 dark:text-stone-50">
                            {titleText}
                        </h3>
                        <span className="text-xs text-stone-400 dark:text-stone-500">{subtitleText}</span>
                    </div>
                    <button
                        type="button"
                        onClick={handleCloseModal}
                        aria-label={t("common.cancel")}
                        className="grid size-8 shrink-0 place-items-center rounded-xl border border-stone-200/80 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900 dark:border-stone-700/80 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
                    >
                        <X className="size-4" />
                    </button>
                </div>

                <div className="mt-4 space-y-2.5">
                    <button
                        type="button"
                        disabled={isRunning || !items.length}
                        onClick={() => void runDownload("zip")}
                        className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-stone-300/80 bg-stone-50/70 px-4 text-sm font-medium text-stone-900 transition hover:border-stone-400 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900/70 dark:text-stone-100 dark:hover:border-stone-500 dark:hover:bg-stone-800"
                    >
                        {activeStrategy === "zip" ? <Loader2 className="size-4 animate-spin" /> : <Package className="size-4 text-amber-500" />}
                        <span>{t("batchDownload.zipButton")}</span>
                    </button>

                    <button
                        type="button"
                        disabled={isRunning || !items.length || !folderSupported}
                        onClick={() => void runDownload("folder")}
                        className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-stone-300/80 bg-stone-50/70 px-4 text-sm font-medium text-stone-900 transition hover:border-stone-400 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900/70 dark:text-stone-100 dark:hover:border-stone-500 dark:hover:bg-stone-800"
                    >
                        {activeStrategy === "folder" ? <Loader2 className="size-4 animate-spin" /> : <FolderDown className="size-4 text-blue-500" />}
                        <span>{t("batchDownload.folderButton")}</span>
                        {!folderSupported ? (
                            <span className="text-xs font-normal text-stone-400 dark:text-stone-500">
                                ({t("batchDownload.folderUnsupported")})
                            </span>
                        ) : null}
                    </button>

                    <button
                        type="button"
                        disabled={isRunning || !items.length}
                        onClick={() => void runDownload("sequential")}
                        className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-stone-300/80 bg-stone-50/70 px-4 text-sm font-medium text-stone-900 transition hover:border-stone-400 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-stone-700 dark:bg-stone-900/70 dark:text-stone-100 dark:hover:border-stone-500 dark:hover:bg-stone-800"
                    >
                        {activeStrategy === "sequential" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4 text-stone-500 dark:text-stone-400" />}
                        <span>{t("batchDownload.sequentialButton")}</span>
                    </button>
                </div>

                {showProgress ? (
                    <div className="mt-4 space-y-2 rounded-xl border border-stone-200/80 bg-stone-50/60 px-3.5 py-2.5 dark:border-stone-800 dark:bg-stone-900/50">
                        <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-stone-700 dark:text-stone-200">
                                {t("batchDownload.progressText", { done: summaryStats.done, total: summaryStats.total })}
                            </span>
                            <div className="flex items-center gap-2">
                                {!isRunning && summaryStats.failed > 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => void runDownload(lastStrategy, true)}
                                        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium text-amber-600 transition hover:bg-amber-500/10 dark:text-amber-400"
                                    >
                                        <RotateCcw className="size-3" />
                                        <span>{t("batchDownload.retryFailed", { count: summaryStats.failed })}</span>
                                    </button>
                                ) : null}
                                {isRunning ? (
                                    <button
                                        type="button"
                                        onClick={handleCancelRun}
                                        className="cursor-pointer rounded-md px-2 py-0.5 font-medium text-red-500 transition hover:bg-red-500/10"
                                    >
                                        {t("batchDownload.cancelDownload")}
                                    </button>
                                ) : null}
                            </div>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800">
                            <div
                                className="h-full rounded-full bg-stone-900 transition-all duration-200 dark:bg-stone-100"
                                style={{ width: `${summaryStats.percent}%` }}
                            />
                        </div>
                    </div>
                ) : null}

                <div className="thin-scrollbar mt-4 max-h-[280px] divide-y divide-stone-200/70 overflow-y-auto dark:divide-stone-800">
                    {items.map((item) => {
                        const state = rowStates[item.id] || { status: "waiting", filename: item.filename };
                        return (
                            <div key={item.id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                                <Tooltip title={state.filename || item.filename} placement="topLeft" mouseEnterDelay={0.4}>
                                    <span className="min-w-0 flex-1 truncate font-medium text-stone-800 dark:text-stone-100">
                                        {state.filename || item.filename}
                                    </span>
                                </Tooltip>
                                <RowStatusText status={state.status} error={state.error} />
                            </div>
                        );
                    })}
                </div>
            </div>
        </Modal>
    );
}

function RowStatusText({ status, error }: { status: ItemStatus; error?: string }) {
    const { t } = useTranslation();
    if (status === "downloading") {
        return (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                <Loader2 className="size-3.5 animate-spin" />
                <span>{t("batchDownload.statusDownloading")}</span>
            </span>
        );
    }
    if (status === "done") {
        return <span className="shrink-0 text-xs font-medium text-emerald-600 dark:text-emerald-400">{t("batchDownload.statusDone")}</span>;
    }
    if (status === "error") {
        return (
            <Tooltip title={error || t("batchDownload.statusFailed")} placement="topRight">
                <span className="shrink-0 cursor-help text-xs font-medium text-red-500 dark:text-red-400">
                    {t("batchDownload.statusFailed")}
                </span>
            </Tooltip>
        );
    }
    return <span className="shrink-0 text-xs text-stone-400 dark:text-stone-500">{t("batchDownload.statusWaiting")}</span>;
}
