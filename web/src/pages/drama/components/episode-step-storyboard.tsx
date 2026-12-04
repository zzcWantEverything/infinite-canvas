import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Modal, Popconfirm, Popover, Select, Tabs, Tag, Tooltip } from "antd";
import {
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Download,
    History,
    Image as ImageIcon,
    Layers,
    Loader2,
    Map as MapIcon,
    Music,
    Package,
    Plus,
    RefreshCw,
    RotateCcw,
    Sparkles,
    Trash2,
    TriangleAlert,
    Upload,
    User,
    Video,
    Wand2,
    X,
} from "lucide-react";

import {
    hasShotOverride,
    normalizeVideoSettingsForModel,
    resolveEffectiveShotVideoParams,
    sanitizeShotOverrideForModel,
    type ShotOverride,
    videoModelRatioOptions,
    videoModelResolutionOptions,
    videoModelSecondOptions,
} from "@/components/copy/copy-settings-panel";
import type { CopyMedia } from "@/components/copy/types";
import { ModelPicker } from "@/components/model-picker";
import { DRAMA_GRID_LAYOUTS } from "@/config/drama-styles";
import { useCopyText } from "@/hooks/use-copy-text";
import { isContentSafetyBlock } from "@/lib/content-safety";
import { cn } from "@/lib/utils";
import { ShotPromptEditor } from "@/pages/copy/components/shot-prompt-editor";
import {
    buildDramaVideoPrompt,
    createEmptyShot,
    normalizeDramaShotUnitTarget,
    patchDramaShotUnitTarget,
    resolveDramaShotRefs,
    resolveEpisodeAssetsByName,
} from "@/services/api/drama";
import { splitPromptAssetTokens } from "@/services/api/copy-video";
import type { AiConfig } from "@/stores/use-config-store";
import type {
    DramaAsset,
    DramaAssetSection,
    DramaCreationMode,
    DramaEpisode,
    DramaGenSettings,
    DramaGridLayout,
    DramaShot,
} from "@/types/drama";

type EpisodeStepStoryboardProps = {
    config: AiConfig;
    mode: DramaCreationMode;
    episode: DramaEpisode;
    projectLibrary: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] };
    shotImageRunning: Record<string, boolean>;
    shotVideoRunning: Record<string, boolean>;
    shotImageErrors: Record<string, string>;
    shotVideoErrors: Record<string, string>;
    assetRunning: Record<string, boolean>;
    batchKind: "" | "shot-image" | "shot-video" | "polish" | "download" | "split";
    onDismissShotError: (shotId: string, kind: "video" | "image") => void;
    onUpdateEpisode: (patch: Partial<DramaEpisode>) => void;
    onUpdateSettings: (patch: Partial<DramaGenSettings>) => void;
    onSplitStoryboard: () => void;
    onPolishAllPrompts: () => void;
    onRegenerateShotPrompt: (shot: DramaShot, index: number) => Promise<void>;
    onGenerateAssetImage: (section: DramaAssetSection, id: string) => void;
    onGenerateShotImage: (shot: DramaShot) => void;
    onGenerateShotVideo: (shot: DramaShot) => void;
    onBatchGenerateShotImages: () => void;
    onBatchGenerateShotVideos: () => void;
    onDownloadShotVideo: (shot: DramaShot, index: number) => void;
    onDownloadAllVideos: () => void;
    onUploadShotStoryboard: (shotId: string, file: File) => void;
    onPreviewImage: (url: string) => void;
};

type WorkspaceMode = "batch" | "focus";

const RATIO_CHOICES = ["16:9", "9:16", "4:3", "3:4", "1:1"];

const ratioAspect = (ratio: string | undefined) => {
    const [w, h] = String(ratio || "9:16").split(":").map(Number);
    return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? `${w} / ${h}` : "9 / 16";
};

export function EpisodeStepStoryboard({
    config,
    mode,
    episode,
    projectLibrary,
    shotImageRunning,
    shotVideoRunning,
    shotImageErrors,
    shotVideoErrors,
    assetRunning,
    batchKind,
    onDismissShotError,
    onUpdateEpisode,
    onUpdateSettings,
    onSplitStoryboard,
    onPolishAllPrompts,
    onRegenerateShotPrompt,
    onGenerateAssetImage,
    onGenerateShotImage,
    onGenerateShotVideo,
    onBatchGenerateShotImages,
    onBatchGenerateShotVideos,
    onDownloadShotVideo,
    onDownloadAllVideos,
    onUploadShotStoryboard,
    onPreviewImage,
}: EpisodeStepStoryboardProps) {
    const copyText = useCopyText();
    const uploadInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetShotRef = useRef<string | null>(null);

    const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("batch");
    const [focusShotId, setFocusShotId] = useState<string>("");
    const [promptRunning, setPromptRunning] = useState<Record<string, boolean>>({});
    const [assetModal, setAssetModal] = useState<{ shotId: string; section: DramaAssetSection } | null>(null);
    const [historyShotId, setHistoryShotId] = useState<string | null>(null);
    const [promptTabByShot, setPromptTabByShot] = useState<Record<string, "video" | "image">>({});
    const [previewTabByShot, setPreviewTabByShot] = useState<Record<string, "video" | "image">>({});

    const shots = episode.shots || [];
    const batchDisabled = Boolean(batchKind);
    const shotUnitTarget = normalizeDramaShotUnitTarget(episode.settings.shotUnitTarget);
    const handleSelectShotUnit = (sec: 15 | 30) => {
        onUpdateSettings(patchDramaShotUnitTarget(episode.settings, sec));
    };

    useEffect(() => {
        if (!shots.length) {
            setFocusShotId("");
            return;
        }
        if (!focusShotId || !shots.some((s) => s.id === focusShotId)) {
            setFocusShotId(shots[0].id);
        }
    }, [shots, focusShotId]);

    const itemImages = useMemo(() => {
        const map: Record<string, CopyMedia> = {};
        const collect = (list: DramaAsset[]) => {
            for (const item of list) {
                if (item.image?.url || item.image?.storageKey) {
                    map[item.id] = { url: item.image.url, storageKey: item.image.storageKey };
                }
            }
        };
        collect([...projectLibrary.roles, ...projectLibrary.scenes, ...projectLibrary.items]);
        collect([...episode.roles, ...episode.scenes, ...episode.items]);
        return map;
    }, [episode.roles, episode.scenes, episode.items, projectLibrary.roles, projectLibrary.scenes, projectLibrary.items]);

    const itemStatus = useMemo(() => {
        const map: Record<string, string> = {};
        for (const [id, running] of Object.entries(assetRunning)) {
            if (running) map[id] = "running";
        }
        return map;
    }, [assetRunning]);

    const allAssetsByName = useMemo(() => {
        const map = resolveEpisodeAssetsByName(episode);
        const appendLibrary = (list: DramaAsset[], kind: "role" | "scene" | "item", section: DramaAssetSection) => {
            for (const item of list) {
                const name = item.name.trim();
                if (name && !map.has(name)) {
                    map.set(name, { id: item.id, name, description: item.description, kind, section });
                }
            }
        };
        appendLibrary(projectLibrary.roles, "role", "roles");
        appendLibrary(projectLibrary.scenes, "scene", "scenes");
        appendLibrary(projectLibrary.items, "item", "items");
        return map;
    }, [episode, projectLibrary]);
    const allAssetNames = useMemo(() => Array.from(allAssetsByName.keys()), [allAssetsByName]);

    const videoDoneCount = shots.filter((s) => Boolean(s.video?.url)).length;
    const imageDoneCount = shots.filter((s) => Boolean(s.storyboardImage?.url)).length;

    const updateShots = (updater: (prev: DramaShot[]) => DramaShot[]) => {
        onUpdateEpisode({ shots: updater(shots) });
    };

    const updateShot = (id: string, patch: Partial<DramaShot>) => {
        if (typeof patch.videoPrompt !== "string") {
            updateShots((prev) => prev.map((shot) => (shot.id === id ? { ...shot, ...patch } : shot)));
            return;
        }

        const mentioned = splitPromptAssetTokens(patch.videoPrompt, allAssetNames)
            .filter((t): t is { type: "mention"; name: string; raw: string } => t.type === "mention")
            .map((t) => t.name);

        const allEpisodeNames = new Set([...episode.roles, ...episode.scenes, ...episode.items].map((a) => a.name));
        const extraSections: Partial<Pick<DramaEpisode, DramaAssetSection>> = {};
        const addedBySection: Record<DramaAssetSection, DramaAsset[]> = {
            roles: [...episode.roles],
            scenes: [...episode.scenes],
            items: [...episode.items],
        };

        for (const sec of ["roles", "scenes", "items"] as const) {
            for (const name of mentioned) {
                if (allEpisodeNames.has(name)) continue;
                const libAsset = (projectLibrary[sec] || []).find((a) => a.name.trim() === name);
                if (libAsset) {
                    addedBySection[sec].push({ ...libAsset, name, sourceId: libAsset.id });
                    allEpisodeNames.add(name);
                    extraSections[sec] = addedBySection[sec];
                }
            }
        }

        const mergeSection = (list: string[], candidates: DramaAsset[]) => {
            const allowed = new Set(candidates.map((c) => c.name));
            const set = new Set(list || []);
            for (const n of mentioned) {
                if (allowed.has(n)) set.add(n);
            }
            return Array.from(set);
        };

        const nextShots = shots.map((shot) => {
            if (shot.id !== id) return shot;
            const next = { ...shot, ...patch };
            return {
                ...next,
                roles: mergeSection(next.roles, addedBySection.roles),
                scenes: mergeSection(next.scenes, addedBySection.scenes),
                items: mergeSection(next.items, addedBySection.items),
            };
        });

        onUpdateEpisode({
            ...extraSections,
            shots: nextShots,
        });
    };

    const insertShotAt = (index: number) => {
        const created = createEmptyShot(String(shotUnitTarget));
        const next = [...shots];
        next.splice(index, 0, created);
        onUpdateEpisode({ shots: next });
        setFocusShotId(created.id);
    };

    const moveShot = (id: string, delta: -1 | 1) => {
        const index = shots.findIndex((s) => s.id === id);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= shots.length) return;
        const next = [...shots];
        [next[index], next[target]] = [next[target], next[index]];
        onUpdateEpisode({ shots: next });
    };

    const removeShot = (id: string) => {
        const next = shots.filter((s) => s.id !== id);
        onUpdateEpisode({ shots: next });
        if (focusShotId === id) setFocusShotId(next[0]?.id || "");
    };

    const patchShotOverride = (shotId: string, patch: ShotOverride) => {
        const shot = shots.find((s) => s.id === shotId);
        if (!shot) return;
        const merged: ShotOverride = { ...(shot.override || {}), ...patch };
        const effectiveModel = merged.videoModel || episode.settings.videoModel;
        const cleaned = sanitizeShotOverrideForModel(merged, effectiveModel);
        updateShot(shotId, { override: cleaned });
    };

    const applyShotParamsToAll = (shot: DramaShot) => {
        const resolved = resolveEffectiveShotVideoParams(
            { duration: shot.durationSeconds },
            episode.settings,
            shot.override,
        );
        onUpdateSettings({
            videoModel: resolved.videoModel,
            videoRatio: resolved.videoRatio,
            videoResolution: resolved.videoResolution,
            videoSeconds: resolved.videoSeconds,
        });
        updateShots((prev) =>
            prev.map((s) => ({
                ...s,
                override: undefined,
                durationSeconds: resolved.videoSeconds,
            })),
        );
    };

    const bindAssetToShot = (shotId: string, section: DramaAssetSection, asset: DramaAsset) => {
        const existsInEpisode = episode[section].some((a) => a.name === asset.name);
        const nextEpisodeList = existsInEpisode ? episode[section] : [...episode[section], { ...asset, sourceId: asset.id }];
        const nextShots = shots.map((s) => {
            if (s.id !== shotId) return s;
            const list = s[section] || [];
            if (list.includes(asset.name)) return s;
            return { ...s, [section]: [...list, asset.name] };
        });
        onUpdateEpisode({
            ...(existsInEpisode ? {} : { [section]: nextEpisodeList }),
            shots: nextShots,
        });
    };

    const unbindAssetFromShot = (shotId: string, section: DramaAssetSection, name: string) => {
        updateShot(shotId, {
            [section]: (shots.find((s) => s.id === shotId)?.[section] || []).filter((n) => n !== name),
        });
    };

    const handleRegenPrompt = async (shot: DramaShot, index: number) => {
        setPromptRunning((prev) => ({ ...prev, [shot.id]: true }));
        try {
            await onRegenerateShotPrompt(shot, index);
        } finally {
            setPromptRunning((prev) => ({ ...prev, [shot.id]: false }));
        }
    };

    const triggerUploadForShot = (shotId: string) => {
        uploadTargetShotRef.current = shotId;
        uploadInputRef.current?.click();
    };

    const topResOptions = videoModelResolutionOptions(episode.settings.videoModel);
    const topSecOptions = videoModelSecondOptions(episode.settings.videoModel, "智能", true);
    const topRatioChoices = useMemo(() => {
        const supported = new Set(videoModelRatioOptions(episode.settings.videoModel).map((r) => r.value));
        return RATIO_CHOICES.map((r) => ({ value: r, unsupported: supported.size > 0 && !supported.has(r) }));
    }, [episode.settings.videoModel]);

    const renderShotAssetSection = (shot: DramaShot, section: DramaAssetSection, label: string, Icon: typeof User) => {
        const names = shot[section] || [];
        const pool = episode[section] || [];
        return (
            <div className="space-y-1">
                <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">{label}</span>
                    <button
                        type="button"
                        onClick={() => setAssetModal({ shotId: shot.id, section })}
                        className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] text-amber-600 transition hover:text-amber-700 dark:text-amber-400"
                    >
                        <Plus className="size-3" />
                        添加
                    </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {names.map((name) => {
                        const asset = pool.find((a) => a.name === name);
                        return (
                            <span
                                key={name}
                                className="inline-flex items-center gap-1 rounded-lg border border-stone-200/80 bg-background px-1.5 py-0.5 text-[11px] text-stone-700 dark:border-stone-700 dark:text-stone-200"
                            >
                                {asset?.image?.url ? (
                                    <img
                                        src={asset.image.url}
                                        alt={name}
                                        className="size-4 cursor-zoom-in rounded object-cover object-top"
                                        onClick={() => onPreviewImage(asset.image!.url)}
                                    />
                                ) : (
                                    <Icon className="size-3 text-stone-400" />
                                )}
                                <span className="max-w-[78px] truncate">{name}</span>
                                {asset?.refAudio ? <Music className="size-2.5 text-amber-500" /> : null}
                                <button
                                    type="button"
                                    onClick={() => unbindAssetFromShot(shot.id, section, name)}
                                    className="cursor-pointer rounded-full p-0.5 text-stone-400 hover:bg-stone-200 hover:text-stone-700 dark:hover:bg-stone-700"
                                    title={`移除 ${name}`}
                                >
                                    <X className="size-2.5" />
                                </button>
                            </span>
                        );
                    })}
                    {!names.length ? <span className="text-[11px] text-stone-400">未绑定</span> : null}
                </div>
            </div>
        );
    };

    const renderShotModelControls = (shot: DramaShot, compact = false) => {
        const override = shot.override || {};
        const effectiveModel = override.videoModel || episode.settings.videoModel;
        const shotResOpts = videoModelResolutionOptions(effectiveModel);
        const shotSecOpts = videoModelSecondOptions(effectiveModel, "智能", true);
        const resolved = resolveEffectiveShotVideoParams({ duration: shot.durationSeconds }, episode.settings, override);

        return (
            <div className={cn("space-y-2", compact ? "" : "rounded-xl border border-stone-200/70 bg-stone-50/60 p-2.5 dark:border-stone-800 dark:bg-stone-900/40")}>
                {!compact ? (
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">当前模型</span>
                        <div className="flex items-center gap-1">
                            {hasShotOverride(override) ? (
                                <button
                                    type="button"
                                    onClick={() => updateShot(shot.id, { override: undefined })}
                                    className="cursor-pointer text-[11px] text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
                                    title="恢复默认"
                                >
                                    <RotateCcw className="size-3" />
                                </button>
                            ) : null}
                            <button
                                type="button"
                                onClick={() => applyShotParamsToAll(shot)}
                                className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-600 transition hover:bg-amber-500/10 dark:text-amber-400"
                            >
                                批量应用
                            </button>
                        </div>
                    </div>
                ) : null}
                <ModelPicker
                    config={config}
                    capability="video"
                    fullWidth
                    allowDefault
                    defaultLabel="跟随全局模型"
                    value={override.videoModel || ""}
                    disabled={batchDisabled}
                    onChange={(model) => patchShotOverride(shot.id, { videoModel: model || undefined })}
                    className="!h-8 !rounded-lg !text-xs"
                />
                <div className="grid grid-cols-2 gap-1.5">
                    <Select
                        size="small"
                        className="w-full"
                        allowClear
                        value={override.seconds || undefined}
                        placeholder={`${resolved.videoSeconds}s`}
                        options={shotSecOpts}
                        disabled={batchDisabled}
                        onChange={(seconds) => patchShotOverride(shot.id, { seconds: seconds || undefined })}
                    />
                    <Select
                        size="small"
                        className="w-full"
                        allowClear
                        value={override.resolution || undefined}
                        placeholder={`${resolved.videoResolution}P`}
                        options={shotResOpts}
                        disabled={batchDisabled}
                        onChange={(resolution) => patchShotOverride(shot.id, { resolution: resolution || undefined })}
                    />
                </div>
            </div>
        );
    };

    const renderShotPreviewPanel = (shot: DramaShot, index: number, large = false) => {
        const videoRunning = Boolean(shotVideoRunning[shot.id]);
        const imageRunning = Boolean(shotImageRunning[shot.id]);
        const videoError = !videoRunning ? shotVideoErrors[shot.id] : "";
        const imageError = !imageRunning ? shotImageErrors[shot.id] : "";
        const hasVideo = Boolean(shot.video?.url);
        const hasStoryboard = Boolean(shot.storyboardImage?.url);
        const effectiveRatio = shot.override?.videoRatio || episode.settings.videoRatio || "9:16";
        const previewKind = previewTabByShot[shot.id] || (hasVideo ? "video" : hasStoryboard ? "image" : "video");
        const { refs, audios } = resolveDramaShotRefs(shot, episode, config);
        const historyTotal = (shot.videoHistory?.length || 0) + (shot.imageHistory?.length || 0);

        return (
            <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <span className="text-[11px] text-stone-500 dark:text-stone-400">画面预览（{effectiveRatio}）</span>
                        {mode === "multi_grid" && (hasVideo || hasStoryboard) ? (
                            <div className="flex rounded-md border border-stone-200 p-0.5 text-[10px] dark:border-stone-700">
                                <button
                                    type="button"
                                    onClick={() => setPreviewTabByShot((p) => ({ ...p, [shot.id]: "video" }))}
                                    className={cn(
                                        "cursor-pointer rounded px-1.5 py-0.5",
                                        previewKind === "video" ? "bg-stone-200 font-medium dark:bg-stone-700" : "text-stone-400",
                                    )}
                                >
                                    视频
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPreviewTabByShot((p) => ({ ...p, [shot.id]: "image" }))}
                                    className={cn(
                                        "cursor-pointer rounded px-1.5 py-0.5",
                                        previewKind === "image" ? "bg-stone-200 font-medium dark:bg-stone-700" : "text-stone-400",
                                    )}
                                >
                                    分镜图
                                </button>
                            </div>
                        ) : null}
                    </div>
                    <Popconfirm
                        title={`确定删除分镜 ${index + 1} 吗？`}
                        okText="删除"
                        cancelText="取消"
                        onConfirm={() => removeShot(shot.id)}
                    >
                        <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} disabled={batchDisabled} />
                    </Popconfirm>
                </div>

                <div
                    className={cn(
                        "relative flex w-full items-center justify-center overflow-hidden rounded-xl border border-stone-200 bg-stone-100 dark:border-stone-800 dark:bg-black",
                        large ? "max-h-[420px]" : "max-h-[260px]",
                    )}
                    style={{ aspectRatio: ratioAspect(effectiveRatio) }}
                >
                    {previewKind === "image" && hasStoryboard ? (
                        <img
                            src={shot.storyboardImage!.url}
                            alt={`分镜 ${index + 1}`}
                            className="h-full w-full cursor-zoom-in object-contain"
                            onClick={() => onPreviewImage(shot.storyboardImage!.url)}
                        />
                    ) : hasVideo ? (
                        <video
                            src={shot.video!.url}
                            controls
                            playsInline
                            preload={shot.video!.url.startsWith("blob:") ? "metadata" : "none"}
                            className="h-full w-full object-contain"
                        />
                    ) : hasStoryboard ? (
                        <img
                            src={shot.storyboardImage!.url}
                            alt={`分镜 ${index + 1}`}
                            className="h-full w-full cursor-zoom-in object-contain"
                            onClick={() => onPreviewImage(shot.storyboardImage!.url)}
                        />
                    ) : (
                        <div className="flex flex-col items-center gap-1.5 text-stone-400">
                            <Video className="size-6 opacity-50" />
                            <span className="text-[11px]">暂无视频 · {refs.length} 张参考图</span>
                        </div>
                    )}

                    {(videoRunning || imageRunning) ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 backdrop-blur-sm">
                            <Loader2 className="size-5 animate-spin" style={{ color: "#fff" }} />
                            <span className="px-3 text-center text-[11px]" style={{ color: "#fff" }}>
                                {videoRunning ? "预计 5-10 分钟完成" : "正在生成分镜图..."}
                            </span>
                        </div>
                    ) : null}
                </div>

                {videoError ? (
                    <div
                        className={cn(
                            "flex items-start gap-2 rounded-xl border px-2.5 py-2 text-[11px] leading-relaxed",
                            isContentSafetyBlock(videoError)
                                ? "border-amber-300/80 bg-amber-50/90 text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
                                : "border-rose-300/80 bg-rose-50/90 text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200",
                        )}
                    >
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                        <div className="min-w-0 flex-1 break-words">
                            <span className="font-semibold">视频生成失败：</span>
                            <span>{videoError}</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => onDismissShotError(shot.id, "video")}
                            aria-label="关闭失败提示"
                            className="shrink-0 cursor-pointer rounded p-0.5 opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                        >
                            <X className="size-3" />
                        </button>
                    </div>
                ) : null}

                {imageError ? (
                    <div
                        className={cn(
                            "flex items-start gap-2 rounded-xl border px-2.5 py-2 text-[11px] leading-relaxed",
                            isContentSafetyBlock(imageError)
                                ? "border-amber-300/80 bg-amber-50/90 text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
                                : "border-rose-300/80 bg-rose-50/90 text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-200",
                        )}
                    >
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                        <div className="min-w-0 flex-1 break-words">
                            <span className="font-semibold">分镜图生成失败：</span>
                            <span>{imageError}</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => onDismissShotError(shot.id, "image")}
                            aria-label="关闭失败提示"
                            className="shrink-0 cursor-pointer rounded p-0.5 opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                        >
                            <X className="size-3" />
                        </button>
                    </div>
                ) : null}

                <div className="flex flex-col gap-1.5">
                    <Button
                        type="primary"
                        size="small"
                        block
                        icon={<Sparkles className="size-3.5" />}
                        loading={videoRunning}
                        disabled={batchDisabled || imageRunning}
                        onClick={() => onGenerateShotVideo(shot)}
                    >
                        {videoRunning ? "预计 5-10 分钟完成" : hasVideo ? "重新生成视频" : "生成视频"}
                    </Button>
                    {mode === "multi_grid" ? (
                        <Button
                            size="small"
                            block
                            icon={<ImageIcon className="size-3.5" />}
                            loading={imageRunning}
                            disabled={batchDisabled || videoRunning}
                            onClick={() => onGenerateShotImage(shot)}
                        >
                            {hasStoryboard ? "重绘分镜图" : "生成分镜图"}
                        </Button>
                    ) : null}
                    <div className="grid grid-cols-3 gap-1.5">
                        <Button
                            size="small"
                            icon={<Upload className="size-3" />}
                            disabled={batchDisabled}
                            onClick={() => triggerUploadForShot(shot.id)}
                        >
                            上传
                        </Button>
                        <Button
                            size="small"
                            icon={<History className="size-3" />}
                            onClick={() => setHistoryShotId(shot.id)}
                        >
                            历史{historyTotal ? ` (${historyTotal})` : ""}
                        </Button>
                        <Button
                            size="small"
                            icon={<Download className="size-3" />}
                            disabled={!hasVideo}
                            onClick={() => onDownloadShotVideo(shot, index)}
                        >
                            下载
                        </Button>
                    </div>
                    {audios.length ? (
                        <div className="text-center text-[10px] text-amber-600 dark:text-amber-400">
                            已挂载 {audios.length} 段角色参考音频
                        </div>
                    ) : null}
                </div>
            </div>
        );
    };

    const renderPromptPanel = (shot: DramaShot, index: number) => {
        const { refs, audios, bindings, boundAssets, maxImages } = resolveDramaShotRefs(shot, episode, config);
        const promptMode = promptTabByShot[shot.id] || "video";
        const isRegenerating = Boolean(promptRunning[shot.id]);
        const boundWithImageCount = boundAssets.filter((b) => Boolean(b.asset.image?.url)).length + (shot.storyboardImage?.url ? 1 : 0);
        const isTruncated = boundWithImageCount > maxImages;

        const refSummaryContent = (
            <div className="w-60 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2 font-medium text-stone-700 dark:text-stone-200">
                    <span>实际上传参考图顺序</span>
                    <span className="text-[10px] font-normal text-stone-400">上限 {maxImages} 张</span>
                </div>
                {bindings.map((b) => (
                    <div key={`${b.index}-${b.name}`} className="flex items-center gap-1.5 text-[11px] text-stone-600 dark:text-stone-300">
                        <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold dark:bg-stone-800">
                            图片{b.index}
                        </span>
                        <span className="truncate">{b.kind === "storyboard" ? b.name : `@${b.name}`}</span>
                    </div>
                ))}
                {isTruncated ? (
                    <div className="border-t border-stone-200/70 pt-1 text-[10px] text-amber-600 dark:border-stone-700 dark:text-amber-400">
                        共 {boundWithImageCount} 张有图资产，超出模型上限 {maxImages} 张的部分未传入（正文 @ 引用优先分配）。
                    </div>
                ) : null}
            </div>
        );

        return (
            <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        {mode === "multi_grid" ? (
                            <div className="flex rounded-md border border-stone-200 p-0.5 text-[11px] dark:border-stone-700">
                                <button
                                    type="button"
                                    onClick={() => setPromptTabByShot((p) => ({ ...p, [shot.id]: "video" }))}
                                    className={cn(
                                        "cursor-pointer rounded px-2 py-0.5",
                                        promptMode === "video" ? "bg-stone-200 font-medium dark:bg-stone-700" : "text-stone-500",
                                    )}
                                >
                                    视频描述词
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPromptTabByShot((p) => ({ ...p, [shot.id]: "image" }))}
                                    className={cn(
                                        "cursor-pointer rounded px-2 py-0.5",
                                        promptMode === "image" ? "bg-stone-200 font-medium dark:bg-stone-700" : "text-stone-500",
                                    )}
                                >
                                    分镜图描述词
                                </button>
                            </div>
                        ) : (
                            <span className="text-xs font-medium text-stone-600 dark:text-stone-300">视频描述词</span>
                        )}

                        {refs.length > 0 ? (
                            <Popover content={refSummaryContent} trigger="hover" placement="top">
                                <span
                                    className={cn(
                                        "inline-flex cursor-help items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                        isTruncated
                                            ? "border-amber-300/80 bg-amber-50/80 text-amber-700 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-300"
                                            : "border-emerald-300/70 bg-emerald-50/80 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-300",
                                    )}
                                >
                                    <ImageIcon className="size-2.5" />
                                    参考图 {refs.length} 张{isTruncated ? ` / 上限${maxImages}` : ""}{audios.length ? ` · 音频 ${audios.length}` : ""}
                                </span>
                            </Popover>
                        ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50/80 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-300">
                                <TriangleAlert className="size-2.5" />
                                无参考图
                            </span>
                        )}
                    </div>

                    <Button
                        size="small"
                        type="link"
                        className="!px-1"
                        icon={<RefreshCw className={`size-3 ${isRegenerating ? "animate-spin" : ""}`} />}
                        disabled={isRegenerating || batchDisabled}
                        onClick={() => void handleRegenPrompt(shot, index)}
                    >
                        重新生成
                    </Button>
                </div>

                {promptMode === "image" && mode === "multi_grid" ? (
                    <Input.TextArea
                        value={shot.imagePrompt || ""}
                        autoSize={{ minRows: 5, maxRows: 12 }}
                        placeholder="输入或编辑该镜多宫格分镜图描述词..."
                        onChange={(e) => updateShot(shot.id, { imagePrompt: e.target.value })}
                    />
                ) : (
                    <ShotPromptEditor
                        value={shot.videoPrompt || ""}
                        placeholder="点击编辑视频描述词，支持使用 @角色名 / @场景名 / @物品名 引用资产"
                        modalTitle={`分镜 ${index + 1} · 视频描述词`}
                        assets={boundAssets}
                        allAssetsByName={allAssetsByName}
                        itemImages={itemImages}
                        itemStatus={itemStatus}
                        bindings={bindings}
                        maxRefs={maxImages}
                        copyTitle="复制完整提示词"
                        onChange={(next) => updateShot(shot.id, { videoPrompt: next })}
                        onCopy={() => copyText(buildDramaVideoPrompt(shot, episode, bindings))}
                        onPreviewImage={onPreviewImage}
                        onGenerateAsset={onGenerateAssetImage}
                    />
                )}
            </div>
        );
    };

    const focusIndex = Math.max(0, shots.findIndex((s) => s.id === focusShotId));
    const activeShot = shots[focusIndex];

    const assetModalShot = assetModal ? shots.find((s) => s.id === assetModal.shotId) : undefined;
    const historyShot = historyShotId ? shots.find((s) => s.id === historyShotId) : undefined;
    const historyShotIndex = historyShot ? shots.findIndex((s) => s.id === historyShot.id) : -1;

    return (
        <>
            <div className="space-y-4">
                <div className="flex justify-center">
                    <div className="inline-flex items-center gap-1 rounded-xl border border-stone-200/80 bg-stone-50/70 p-1 dark:border-stone-800 dark:bg-stone-900/50">
                        <button
                            type="button"
                            onClick={() => setWorkspaceMode("batch")}
                            className={cn(
                                "cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium transition",
                                workspaceMode === "batch"
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100",
                            )}
                        >
                            批量分镜工作台 ({shots.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setWorkspaceMode("focus")}
                            className={cn(
                                "cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium transition",
                                workspaceMode === "focus"
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100",
                            )}
                        >
                            智能分镜工作台
                        </button>
                    </div>
                </div>

                <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-stone-200/70 bg-background px-4 py-3 dark:border-stone-800">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                            <span className="text-[11px] text-stone-400">比例</span>
                            <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                            {topRatioChoices.map(({ value, unsupported }) => {
                                const active = episode.settings.videoRatio === value;
                                return (
                                    <button
                                        key={value}
                                        type="button"
                                        disabled={batchDisabled || unsupported}
                                        onClick={() => onUpdateSettings({ videoRatio: value, imageRatio: value })}
                                        className={cn(
                                            "cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40",
                                            active
                                                ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                                                : "text-stone-500 hover:bg-stone-200/60 dark:text-stone-400 dark:hover:bg-stone-800",
                                        )}
                                    >
                                        {value}
                                    </button>
                                );
                            })}
                        </div>

                        {mode === "multi_grid" ? (
                            <>
                                <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                                    <span className="text-[11px] text-stone-400">布局</span>
                                    <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                                    <Select
                                        variant="borderless"
                                        size="small"
                                        className="!w-[104px]"
                                        value={episode.settings.gridLayout}
                                        disabled={batchDisabled}
                                        options={DRAMA_GRID_LAYOUTS.map((l) => ({ value: l.id, label: l.name }))}
                                        onChange={(gridLayout: DramaGridLayout) => onUpdateSettings({ gridLayout })}
                                    />
                                </div>
                                <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                                    <span className="text-[11px] text-stone-400">生图</span>
                                    <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                                    <ModelPicker
                                        config={config}
                                        capability="image"
                                        value={episode.settings.imageModel}
                                        disabled={batchDisabled}
                                        onChange={(imageModel) => onUpdateSettings({ imageModel })}
                                        className="!border-0 !bg-transparent !px-1 !shadow-none"
                                    />
                                </div>
                            </>
                        ) : null}

                        <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                            <span className="text-[11px] text-stone-400">视频</span>
                            <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                            <ModelPicker
                                config={config}
                                capability="video"
                                value={episode.settings.videoModel}
                                disabled={batchDisabled}
                                onChange={(videoModel) =>
                                    onUpdateSettings(normalizeVideoSettingsForModel(episode.settings, videoModel))
                                }
                                className="!border-0 !bg-transparent !px-1 !shadow-none"
                            />
                            <Select
                                variant="borderless"
                                size="small"
                                className="!w-[72px]"
                                value={episode.settings.videoResolution}
                                disabled={batchDisabled}
                                options={topResOptions}
                                onChange={(videoResolution) => onUpdateSettings({ videoResolution })}
                            />
                            <Select
                                variant="borderless"
                                size="small"
                                className="!w-[76px]"
                                value={episode.settings.videoSeconds}
                                disabled={batchDisabled}
                                options={topSecOptions}
                                onChange={(videoSeconds) => onUpdateSettings({ videoSeconds })}
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <Tooltip title="单条分镜目标时长：15s 约 10~15 秒/条，30s 约 20~30 秒/条（将连续镜头合并，减少条数）">
                            <div className="flex h-8 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                                <span className="text-[11px] text-stone-400">分镜时长</span>
                                <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                                {([15, 30] as const).map((sec) => {
                                    const active = shotUnitTarget === sec;
                                    return (
                                        <button
                                            key={sec}
                                            type="button"
                                            disabled={batchDisabled}
                                            aria-pressed={active}
                                            onClick={() => handleSelectShotUnit(sec)}
                                            className={cn(
                                                "cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40",
                                                active
                                                    ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                                                    : "text-stone-500 hover:bg-stone-200/60 dark:text-stone-400 dark:hover:bg-stone-800",
                                            )}
                                        >
                                            {sec}s
                                        </button>
                                    );
                                })}
                            </div>
                        </Tooltip>
                        {shots.length ? (
                            <Popconfirm
                                title={`将按单条约 ${shotUnitTarget}s 重新拆解剧本并覆盖当前分镜列表，确定继续？`}
                                okText="重新拆解"
                                cancelText="取消"
                                onConfirm={onSplitStoryboard}
                            >
                                <Button size="small" icon={<Wand2 className="size-3.5" />} loading={batchKind === "split"} disabled={batchDisabled}>
                                    重新拆解分镜
                                </Button>
                            </Popconfirm>
                        ) : (
                            <Button
                                size="small"
                                icon={<Wand2 className="size-3.5" />}
                                loading={batchKind === "split"}
                                disabled={batchDisabled}
                                onClick={onSplitStoryboard}
                            >
                                AI 拆解分镜
                            </Button>
                        )}
                        <Button
                            size="small"
                            icon={<RefreshCw className="size-3.5" />}
                            loading={batchKind === "polish"}
                            disabled={batchDisabled || !shots.length}
                            onClick={onPolishAllPrompts}
                        >
                            梳理描述词
                        </Button>
                        {mode === "multi_grid" ? (
                            <Button
                                size="small"
                                icon={<ImageIcon className="size-3.5" />}
                                loading={batchKind === "shot-image"}
                                disabled={batchDisabled || !shots.length}
                                onClick={onBatchGenerateShotImages}
                            >
                                {imageDoneCount}/{shots.length} 批量分镜图
                            </Button>
                        ) : null}
                        <Button
                            type="primary"
                            size="small"
                            icon={<Video className="size-3.5" />}
                            loading={batchKind === "shot-video"}
                            disabled={batchDisabled || !shots.length}
                            onClick={onBatchGenerateShotVideos}
                        >
                            {videoDoneCount}/{shots.length} 批量视频
                        </Button>
                        <Button
                            size="small"
                            icon={<Download className="size-3.5" />}
                            loading={batchKind === "download"}
                            disabled={batchDisabled || videoDoneCount === 0}
                            onClick={onDownloadAllVideos}
                        >
                            下载视频
                        </Button>
                    </div>
                </section>

                {!shots.length ? (
                    <section className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-stone-300 bg-background p-6 text-center dark:border-stone-700">
                        <Layers className="size-8 text-stone-300 dark:text-stone-600" />
                        <div className="text-sm font-semibold text-stone-800 dark:text-stone-100">开始创建分镜</div>
                        <p className="max-w-md text-xs text-stone-400 dark:text-stone-500">
                            可点击「AI 一键拆解分镜」根据剧本与已定角色/场景自动生成分镜，或手动添加空白分镜。
                        </p>
                        <div className="grid w-full max-w-md grid-cols-2 gap-2.5">
                            {([
                                [15, "每条约 10~15 秒，适合常规短剧"],
                                [30, "每条约 20~30 秒，多镜头合并少条数"],
                            ] as const).map(([sec, hint]) => {
                                const active = shotUnitTarget === sec;
                                return (
                                    <button
                                        key={sec}
                                        type="button"
                                        disabled={batchDisabled}
                                        aria-pressed={active}
                                        onClick={() => handleSelectShotUnit(sec)}
                                        className={cn(
                                            "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-center transition",
                                            active
                                                ? "border-amber-500/80 bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300"
                                                : "border-stone-200/80 bg-stone-50/50 text-stone-700 hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900/40 dark:text-stone-300 dark:hover:border-stone-700",
                                        )}
                                    >
                                        <span className="flex items-center gap-1 text-base font-semibold leading-none tabular-nums">
                                            {active ? <Check className="size-3.5" /> : null}
                                            <span>{sec}s</span>
                                        </span>
                                        <span className="text-[11px] opacity-75">{hint}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button type="primary" icon={<Wand2 className="size-3.5" />} loading={batchKind === "split"} onClick={onSplitStoryboard}>
                                AI 一键拆解分镜
                            </Button>
                            <Button icon={<Plus className="size-3.5" />} onClick={() => insertShotAt(0)}>
                                手动添加分镜
                            </Button>
                        </div>
                    </section>
                ) : workspaceMode === "batch" ? (
                    <div className="space-y-3">
                        <div className="flex justify-center">
                            <button
                                type="button"
                                onClick={() => insertShotAt(0)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-stone-300 px-3 py-1 text-[11px] text-stone-400 transition hover:border-amber-500/60 hover:text-amber-600 dark:border-stone-700"
                            >
                                <Plus className="size-3" />
                                在此插入分镜
                            </button>
                        </div>

                        {shots.map((shot, index) => (
                            <div key={shot.id} className="space-y-3">
                                <section className="grid grid-cols-1 overflow-hidden rounded-2xl border border-stone-200/80 bg-background dark:border-stone-800 lg:grid-cols-[44px_1.15fr_0.95fr_1.35fr_0.95fr]">
                                    <div className="flex items-center justify-between gap-2 border-b border-stone-200/70 bg-stone-50/70 px-3 py-2 dark:border-stone-800 dark:bg-stone-900/50 lg:flex-col lg:justify-center lg:border-b-0 lg:border-r lg:px-1 lg:py-3">
                                        <button
                                            type="button"
                                            disabled={index === 0}
                                            onClick={() => moveShot(shot.id, -1)}
                                            className="cursor-pointer rounded p-0.5 text-stone-400 hover:text-stone-700 disabled:opacity-30 dark:hover:text-stone-200"
                                        >
                                            <ChevronUp className="size-3.5" />
                                        </button>
                                        <div className="text-center">
                                            <div className="text-sm font-bold tabular-nums text-amber-600 dark:text-amber-400">
                                                {index + 1}
                                            </div>
                                            <div className="text-[9px] tracking-widest text-stone-400">FRAME</div>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={index === shots.length - 1}
                                            onClick={() => moveShot(shot.id, 1)}
                                            className="cursor-pointer rounded p-0.5 text-stone-400 hover:text-stone-700 disabled:opacity-30 dark:hover:text-stone-200"
                                        >
                                            <ChevronDown className="size-3.5" />
                                        </button>
                                    </div>

                                    <div className="border-b border-stone-200/70 p-3 dark:border-stone-800 lg:border-b-0 lg:border-r">
                                        <div className="mb-1.5 flex items-center justify-between gap-2">
                                            <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">文案</span>
                                            {shot.durationSeconds ? (
                                                <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] tabular-nums text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                                                    约 {shot.durationSeconds}s
                                                </span>
                                            ) : null}
                                        </div>
                                        <Input.TextArea
                                            value={shot.scriptText}
                                            autoSize={{ minRows: 7, maxRows: 16 }}
                                            placeholder="[场景：...]&#10;[开场站位]：...&#10;[视频画面]：...&#10;[尾帧画面]：..."
                                            onChange={(e) => updateShot(shot.id, { scriptText: e.target.value })}
                                            className="!text-xs !leading-relaxed"
                                        />
                                    </div>

                                    <div className="flex flex-col justify-between gap-3 border-b border-stone-200/70 p-3 dark:border-stone-800 lg:border-b-0 lg:border-r">
                                        <div className="space-y-2.5">
                                            <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">人物/场景/物品</div>
                                            {renderShotAssetSection(shot, "roles", "人物", User)}
                                            {renderShotAssetSection(shot, "scenes", "场景", MapIcon)}
                                            {renderShotAssetSection(shot, "items", "物品", Package)}
                                        </div>
                                        {renderShotModelControls(shot)}
                                    </div>

                                    <div className="border-b border-stone-200/70 p-3 dark:border-stone-800 lg:border-b-0 lg:border-r">
                                        {renderPromptPanel(shot, index)}
                                    </div>

                                    <div className="p-3">{renderShotPreviewPanel(shot, index)}</div>
                                </section>

                                <div className="flex justify-center">
                                    <button
                                        type="button"
                                        onClick={() => insertShotAt(index + 1)}
                                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-stone-300 px-3 py-1 text-[11px] text-stone-400 transition hover:border-amber-500/60 hover:text-amber-600 dark:border-stone-700"
                                    >
                                        <Plus className="size-3" />
                                        在此插入分镜
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : activeShot ? (
                    <div className="space-y-4">
                        <section className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                            <div className="mb-3 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="small"
                                        icon={<ChevronLeft className="size-3.5" />}
                                        disabled={focusIndex <= 0}
                                        onClick={() => setFocusShotId(shots[focusIndex - 1].id)}
                                    >
                                        上分镜
                                    </Button>
                                    <span className="rounded-lg bg-stone-100 px-3 py-1 text-xs font-semibold tabular-nums text-stone-800 dark:bg-stone-800 dark:text-stone-100">
                                        分镜 {focusIndex + 1} / {shots.length}
                                    </span>
                                    {activeShot.durationSeconds ? (
                                        <span className="rounded bg-stone-100 px-2 py-1 text-[11px] tabular-nums text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                                            约 {activeShot.durationSeconds}s
                                        </span>
                                    ) : null}
                                    <Button
                                        size="small"
                                        icon={<ChevronRight className="size-3.5" />}
                                        disabled={focusIndex >= shots.length - 1}
                                        onClick={() => setFocusShotId(shots[focusIndex + 1].id)}
                                    >
                                        下分镜
                                    </Button>
                                </div>
                                <div className="flex items-center gap-2">
                                    {renderShotModelControls(activeShot, true)}
                                </div>
                            </div>

                            <div className="mx-auto max-w-2xl">{renderShotPreviewPanel(activeShot, focusIndex, true)}</div>
                        </section>

                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                            <section className="space-y-3 rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                                <div className="text-xs font-semibold text-stone-800 dark:text-stone-100">人物 / 场景 / 物品 & 分镜文案</div>
                                <div className="space-y-2.5 rounded-xl border border-stone-200/70 bg-stone-50/60 p-3 dark:border-stone-800 dark:bg-stone-900/40">
                                    {renderShotAssetSection(activeShot, "roles", "角色", User)}
                                    {renderShotAssetSection(activeShot, "scenes", "场景", MapIcon)}
                                    {renderShotAssetSection(activeShot, "items", "物品", Package)}
                                </div>
                                <Input.TextArea
                                    value={activeShot.scriptText}
                                    autoSize={{ minRows: 6, maxRows: 14 }}
                                    placeholder="编辑分镜文案..."
                                    onChange={(e) => updateShot(activeShot.id, { scriptText: e.target.value })}
                                    className="!text-xs"
                                />
                            </section>

                            <section className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                                {renderPromptPanel(activeShot, focusIndex)}
                            </section>
                        </div>

                        <section className="rounded-2xl border border-stone-200/70 bg-background p-3 dark:border-stone-800">
                            <div className="mb-2 text-xs font-semibold text-stone-700 dark:text-stone-200">分镜文案序列</div>
                            <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
                                {shots.map((shot, idx) => {
                                    const isActive = shot.id === activeShot.id;
                                    return (
                                        <button
                                            key={shot.id}
                                            type="button"
                                            onClick={() => setFocusShotId(shot.id)}
                                            className={cn(
                                                "flex w-44 shrink-0 cursor-pointer flex-col gap-1.5 rounded-xl border p-2.5 text-left transition",
                                                isActive
                                                    ? "border-amber-500/80 bg-amber-500/10 ring-1 ring-amber-500/30"
                                                    : "border-stone-200/80 bg-stone-50/50 hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900/40",
                                            )}
                                        >
                                            <div className="flex items-center justify-between text-xs font-semibold">
                                                <span className="text-amber-600 dark:text-amber-400">分镜 {idx + 1}</span>
                                                {shot.video?.url ? (
                                                    <Tag color="green" className="m-0 text-[10px]">
                                                        已生成
                                                    </Tag>
                                                ) : shotVideoErrors[shot.id] ? (
                                                    <Tag color={isContentSafetyBlock(shotVideoErrors[shot.id]) ? "orange" : "red"} className="m-0 text-[10px]">
                                                        失败
                                                    </Tag>
                                                ) : null}
                                            </div>
                                            <p className="line-clamp-3 text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
                                                {shot.scriptText || shot.videoPrompt || "空白分镜"}
                                            </p>
                                        </button>
                                    );
                                })}
                                <button
                                    type="button"
                                    onClick={() => insertShotAt(shots.length)}
                                    className="flex w-32 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-stone-300 text-xs text-stone-400 transition hover:border-amber-500/60 hover:text-amber-600 dark:border-stone-700"
                                >
                                    <Plus className="size-4" />
                                    <span>添加分镜</span>
                                </button>
                            </div>
                        </section>
                    </div>
                ) : null}
            </div>

            <input
                ref={uploadInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    const shotId = uploadTargetShotRef.current;
                    uploadTargetShotRef.current = null;
                    e.target.value = "";
                    if (file && shotId) onUploadShotStoryboard(shotId, file);
                }}
            />

            {/* 管理当前分镜的人物/场景/物品 */}
            <Modal
                open={Boolean(assetModal && assetModalShot)}
                title={
                    assetModal?.section === "roles"
                        ? "管理人物"
                        : assetModal?.section === "scenes"
                          ? "管理场景"
                          : "管理物品"
                }
                footer={null}
                width={560}
                onCancel={() => setAssetModal(null)}
                destroyOnHidden
            >
                {assetModal && assetModalShot ? (() => {
                    const sec = assetModal.section;
                    const boundNames = new Set(assetModalShot[sec] || []);
                    const epList = episode[sec] || [];
                    const epNameSet = new Set(epList.map((a) => a.name));
                    const libOnly = (projectLibrary[sec] || []).filter((a) => !epNameSet.has(a.name));
                    const combined = [...epList, ...libOnly];
                    return (
                        <div className="space-y-3 pt-2">
                            <div className="text-xs text-stone-400">选择要挂载到本分镜的参考资产（点击切换绑定状态）</div>
                            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                                {combined.map((asset) => {
                                    const isBound = boundNames.has(asset.name);
                                    return (
                                        <div
                                            key={asset.id}
                                            className="flex items-center gap-3 rounded-xl border border-stone-200/80 p-2.5 dark:border-stone-800"
                                        >
                                            <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-stone-100 dark:bg-stone-900">
                                                {asset.image?.url ? (
                                                    <img src={asset.image.url} alt={asset.name} className="h-full w-full object-cover object-top" />
                                                ) : (
                                                    <span className="text-[10px] text-stone-400">无图</span>
                                                )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate text-xs font-semibold text-stone-900 dark:text-stone-100">
                                                    {asset.name}
                                                </div>
                                                <p className="line-clamp-1 text-[11px] text-stone-500 dark:text-stone-400">
                                                    {asset.description || "暂无描述"}
                                                </p>
                                            </div>
                                            <Button
                                                size="small"
                                                type={isBound ? "default" : "primary"}
                                                icon={isBound ? <Check className="size-3" /> : <Plus className="size-3" />}
                                                onClick={() =>
                                                    isBound
                                                        ? unbindAssetFromShot(assetModalShot.id, sec, asset.name)
                                                        : bindAssetToShot(assetModalShot.id, sec, asset)
                                                }
                                            >
                                                {isBound ? "已添加" : "添加"}
                                            </Button>
                                        </div>
                                    );
                                })}
                                {!combined.length ? (
                                    <div className="py-8 text-center text-xs text-stone-400">
                                        暂无可用资产，请先在「角色场景」步骤添加
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    );
                })() : null}
            </Modal>

            {/* 分镜资源记录弹窗 */}
            <Modal
                open={Boolean(historyShot)}
                title={`分镜 ${historyShotIndex + 1} - 资源记录`}
                footer={null}
                width={740}
                onCancel={() => setHistoryShotId(null)}
                destroyOnHidden
            >
                {historyShot ? (
                    <Tabs
                        items={[
                            {
                                key: "video",
                                label: `视频 (${historyShot.videoHistory?.length || 0})`,
                                children: historyShot.videoHistory?.length ? (
                                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                                        {historyShot.videoHistory.map((media, idx) => {
                                            const active =
                                                Boolean(historyShot.video?.storageKey) &&
                                                historyShot.video?.storageKey === media.storageKey;
                                            return (
                                                <div
                                                    key={`${media.storageKey}-${idx}`}
                                                    className={cn(
                                                        "overflow-hidden rounded-xl border",
                                                        active ? "border-amber-500" : "border-stone-200 dark:border-stone-800",
                                                    )}
                                                >
                                                    <div className="aspect-video bg-black">
                                                        <video
                                                            src={media.url}
                                                            controls
                                                            playsInline
                                                            preload={media.url.startsWith("blob:") ? "metadata" : "none"}
                                                            className="h-full w-full object-contain"
                                                        />
                                                    </div>
                                                    <div className="p-2">
                                                        <Button
                                                            size="small"
                                                            block
                                                            disabled={active}
                                                            icon={active ? <Check className="size-3.5" /> : undefined}
                                                            onClick={() => updateShot(historyShot.id, { video: media })}
                                                        >
                                                            {active ? "使用中" : "使用此结果"}
                                                        </Button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="py-10 text-center text-xs text-stone-400">暂无视频生成记录</div>
                                ),
                            },
                            {
                                key: "image",
                                label: `分镜图 (${historyShot.imageHistory?.length || 0})`,
                                children: historyShot.imageHistory?.length ? (
                                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                                        {historyShot.imageHistory.map((media, idx) => {
                                            const active =
                                                Boolean(historyShot.storyboardImage?.storageKey) &&
                                                historyShot.storyboardImage?.storageKey === media.storageKey;
                                            return (
                                                <div
                                                    key={`${media.storageKey}-${idx}`}
                                                    className={cn(
                                                        "overflow-hidden rounded-xl border",
                                                        active ? "border-amber-500" : "border-stone-200 dark:border-stone-800",
                                                    )}
                                                >
                                                    <div className="aspect-video bg-black">
                                                        <img
                                                            src={media.url}
                                                            alt=""
                                                            className="h-full w-full cursor-zoom-in object-contain"
                                                            onClick={() => onPreviewImage(media.url)}
                                                        />
                                                    </div>
                                                    <div className="p-2">
                                                        <Button
                                                            size="small"
                                                            block
                                                            disabled={active}
                                                            icon={active ? <Check className="size-3.5" /> : undefined}
                                                            onClick={() => updateShot(historyShot.id, { storyboardImage: media })}
                                                        >
                                                            {active ? "使用中" : "使用此结果"}
                                                        </Button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="py-10 text-center text-xs text-stone-400">暂无分镜图记录</div>
                                ),
                            },
                        ]}
                    />
                ) : null}
            </Modal>
        </>
    );
}
