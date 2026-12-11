import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button, Checkbox, Modal, Segmented, Tag } from "antd";
import { AlertCircle, ChevronDown, ChevronUp, Clapperboard, Image as ImageIcon, Link2, Settings2, Sparkles } from "lucide-react";

import { ImageSettingsPanel, imageQualityLabel, imageSizeLabel } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { VideoSettingsPanel, videoModeLabel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@/components/video-settings-panel";
import { clampSecondsToModel, defaultVideoRatioForModel, defaultVideoSecondsForModel, videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import { canvasThemes } from "@/lib/canvas-theme";
import { hasResumableImageTask, hasResumableVideoTask } from "@/lib/canvas/canvas-generation-helpers";
import { computeMediaSize, computeVideoSize, inferMediaRatio, inferMediaScale, inferVideoRatio } from "@/lib/media-size";
import { catalogVariant, modelCatalogVersion, subscribeModelCatalog } from "@/services/api/model-catalog";
import { defaultConfig, modelOptionLabel, modelOptionName, resolveModelForCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

export type GroupBatchGenerateVideoPayload = {
    kind: "video";
    groupId: string;
    targetNodeIds: string[];
    model: string;
    vquality: string;
    size: string;
    videoSeconds: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    videoMode: string;
};

export type GroupBatchGenerateImagePayload = {
    kind: "image";
    groupId: string;
    targetNodeIds: string[];
    model: string;
    quality: string;
    size: string;
    background: string;
    count: string;
};

export type GroupBatchGeneratePayload = GroupBatchGenerateVideoPayload | GroupBatchGenerateImagePayload;

type BatchTargetKind = "video" | "image";

type Props = {
    open: boolean;
    group: CanvasNodeData | null;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    effectiveConfig: AiConfig;
    onClose: () => void;
    onConfirm: (payload: GroupBatchGeneratePayload) => void;
};

const INITIAL_LIST_LIMIT = 40;

function sortNodesVisually(items: CanvasNodeData[]): CanvasNodeData[] {
    return [...items].sort((a, b) => {
        if (Math.abs(a.position.y - b.position.y) > 40) return a.position.y - b.position.y;
        return a.position.x - b.position.x;
    });
}

function isVideoNodeRunningOrQueued(node: CanvasNodeData): boolean {
    const status = node.metadata?.status;
    return status === "loading" || status === "pending" || hasResumableVideoTask(node);
}

function isImageNodeRunningOrQueued(node: CanvasNodeData): boolean {
    const status = node.metadata?.status;
    return status === "loading" || status === "pending" || hasResumableImageTask(node);
}

function normalizeImageSizeForModel(model: string, currentSize: string): string {
    const variant = catalogVariant(model);
    if (!variant?.capabilities?.fields) return currentSize || "auto";
    const allowedScalesRaw = variant.capabilities.fields.resolution?.enum;
    const allowedRatiosRaw = variant.capabilities.fields.ratio?.enum;
    const allowedScales = Array.isArray(allowedScalesRaw) && allowedScalesRaw.length
        ? allowedScalesRaw.map((v) => String(v).trim().toLowerCase())
        : null;
    const allowedRatios = Array.isArray(allowedRatiosRaw) && allowedRatiosRaw.length
        ? allowedRatiosRaw.map((v) => String(v).trim())
        : null;
    let scale = inferMediaScale(currentSize || "auto");
    let ratio = inferMediaRatio(currentSize || "auto");
    let changed = false;
    if (allowedScales && scale !== "auto" && !allowedScales.includes(scale)) {
        scale = allowedScales[0];
        changed = true;
    }
    if (allowedRatios && ratio !== "auto" && !allowedRatios.includes(ratio)) {
        ratio = allowedRatios.includes("1:1") ? "1:1" : allowedRatios[0];
        changed = true;
    }
    if (!changed) return currentSize || "auto";
    return computeMediaSize(scale, ratio === "auto" ? "1:1" : ratio);
}

export function CanvasGroupBatchGenerateModal({
    open,
    group,
    nodes,
    connections,
    effectiveConfig,
    onClose,
    onConfirm,
}: Props) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const catalogVersion = useSyncExternalStore(subscribeModelCatalog, modelCatalogVersion, modelCatalogVersion);

    const [activeKind, setActiveKind] = useState<BatchTargetKind>("video");

    // Video parameters
    const [videoModel, setVideoModel] = useState("");
    const [vquality, setVquality] = useState("480");
    const [videoSize, setVideoSize] = useState("720x1280");
    const [videoSeconds, setVideoSeconds] = useState("15");
    const [videoGenerateAudio, setVideoGenerateAudio] = useState("true");
    const [videoWatermark, setVideoWatermark] = useState("false");
    const [videoMode, setVideoMode] = useState("frames");

    // Image parameters
    const [imageModel, setImageModel] = useState("");
    const [imageQuality, setImageQuality] = useState("auto");
    const [imageSize, setImageSize] = useState("auto");
    const [imageBackground, setImageBackground] = useState("");
    const [imageCount, setImageCount] = useState("1");

    const [includeCompleted, setIncludeCompleted] = useState(false);
    const [settingsExpanded, setSettingsExpanded] = useState(false);
    const [showAllTargets, setShowAllTargets] = useState(false);

    const memberVideos = useMemo(() => {
        if (!group) return [];
        const raw = nodes.filter(
            (node) => node.type === CanvasNodeType.Video && node.metadata?.groupId === group.id,
        );
        return sortNodesVisually(raw);
    }, [group, nodes]);

    const memberImages = useMemo(() => {
        if (!group) return [];
        const raw = nodes.filter(
            (node) => node.type === CanvasNodeType.Image && node.metadata?.groupId === group.id,
        );
        return sortNodesVisually(raw);
    }, [group, nodes]);

    const hasVideos = memberVideos.length > 0;
    const hasImages = memberImages.length > 0;
    const hasBothKinds = hasVideos && hasImages;

    const refCountByNodeId = useMemo(() => {
        const map = new Map<string, number>();
        for (const conn of connections) {
            map.set(conn.toNodeId, (map.get(conn.toNodeId) || 0) + 1);
        }
        return map;
    }, [connections]);

    const categorizedVideos = useMemo(() => {
        const running: CanvasNodeData[] = [];
        const noPrompt: CanvasNodeData[] = [];
        const completed: CanvasNodeData[] = [];
        const pending: CanvasNodeData[] = [];

        for (const node of memberVideos) {
            if (isVideoNodeRunningOrQueued(node)) {
                running.push(node);
                continue;
            }
            if (!(node.metadata?.prompt || "").trim()) {
                noPrompt.push(node);
                continue;
            }
            if (node.metadata?.content) {
                completed.push(node);
            } else {
                pending.push(node);
            }
        }
        return { running, noPrompt, completed, pending };
    }, [memberVideos]);

    const categorizedImages = useMemo(() => {
        const running: CanvasNodeData[] = [];
        const noPrompt: CanvasNodeData[] = [];
        const completed: CanvasNodeData[] = [];
        const pending: CanvasNodeData[] = [];

        for (const node of memberImages) {
            if (isImageNodeRunningOrQueued(node)) {
                running.push(node);
                continue;
            }
            if (!(node.metadata?.prompt || "").trim()) {
                noPrompt.push(node);
                continue;
            }
            if (node.metadata?.content) {
                completed.push(node);
            } else {
                pending.push(node);
            }
        }
        return { running, noPrompt, completed, pending };
    }, [memberImages]);

    // Initialize both video & image defaults each time the modal opens.
    useEffect(() => {
        if (!open || !group) return;

        // Pick initial kind: prefer the kind that has members (and if both exist, prefer the one with pending nodes, else images if only images).
        let nextKind: BatchTargetKind = "video";
        if (memberImages.length > 0 && memberVideos.length === 0) {
            nextKind = "image";
        } else if (memberVideos.length > 0 && memberImages.length === 0) {
            nextKind = "video";
        } else if (categorizedImages.pending.length > 0 && categorizedVideos.pending.length === 0) {
            nextKind = "image";
        }
        setActiveKind(nextKind);

        // Video defaults
        const videoSample = categorizedVideos.pending[0] || memberVideos[0];
        const initialVideoModel =
            videoSample?.metadata?.model ||
            effectiveConfig.videoModel ||
            resolveModelForCapability(effectiveConfig, undefined, "video");
        const bareVideo = modelOptionName(initialVideoModel);
        const cap = videoModelCapability(bareVideo);
        const initVquality =
            videoSample?.metadata?.vquality ||
            (bareVideo ? videoModelDefaultResolution(bareVideo) : undefined) ||
            effectiveConfig.vquality ||
            defaultConfig.vquality;
        const rawRatio = inferVideoRatio(
            videoSample?.metadata?.size || (bareVideo ? defaultVideoRatioForModel(bareVideo) : "9:16"),
        );
        const safeRatio =
            cap && cap.ratios.length && !cap.ratios.includes(rawRatio)
                ? defaultVideoRatioForModel(bareVideo)
                : rawRatio;
        const initVideoSize = computeVideoSize(initVquality, safeRatio);
        const rawSeconds =
            videoSample?.metadata?.seconds ||
            (bareVideo ? defaultVideoSecondsForModel(bareVideo) : effectiveConfig.videoSeconds || defaultConfig.videoSeconds);
        const initSeconds = bareVideo ? clampSecondsToModel(bareVideo, rawSeconds) : rawSeconds;

        setVideoModel(initialVideoModel);
        setVquality(initVquality);
        setVideoSize(initVideoSize);
        setVideoSeconds(initSeconds);
        setVideoGenerateAudio(
            videoSample?.metadata?.generateAudio || effectiveConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        );
        setVideoWatermark(
            videoSample?.metadata?.watermark || effectiveConfig.videoWatermark || defaultConfig.videoWatermark,
        );
        setVideoMode(videoSample?.metadata?.videoMode || effectiveConfig.videoMode || defaultConfig.videoMode);

        // Image defaults
        const imageSample = categorizedImages.pending[0] || memberImages[0];
        const initialImageModel =
            imageSample?.metadata?.model ||
            effectiveConfig.imageModel ||
            resolveModelForCapability(effectiveConfig, undefined, "image");
        const rawImageSize = imageSample?.metadata?.size || effectiveConfig.size || defaultConfig.size || "auto";
        const initImageSize = normalizeImageSizeForModel(initialImageModel, rawImageSize);
        const initImageQuality = imageSample?.metadata?.quality || effectiveConfig.quality || defaultConfig.quality || "auto";
        const initImageBackground = imageSample?.metadata?.background ?? effectiveConfig.background ?? defaultConfig.background ?? "";
        const initImageCount = imageSample?.metadata?.count ? String(imageSample.metadata.count) : "1";

        setImageModel(initialImageModel);
        setImageQuality(initImageQuality);
        setImageSize(initImageSize);
        setImageBackground(initImageBackground);
        setImageCount(initImageCount);

        setIncludeCompleted(false);
        setSettingsExpanded(false);
        setShowAllTargets(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, group?.id]);

    const handleKindSwitch = (next: BatchTargetKind) => {
        setActiveKind(next);
        setIncludeCompleted(false);
        setSettingsExpanded(false);
        setShowAllTargets(false);
    };

    const handleVideoModelChange = (nextModel: string) => {
        setVideoModel(nextModel);
        const bare = modelOptionName(nextModel);
        const cap = videoModelCapability(bare);
        const nextVquality = (bare ? videoModelDefaultResolution(bare) : undefined) || vquality || "480";
        const currentRatio = inferVideoRatio(videoSize || "9:16");
        const nextRatio =
            cap && cap.ratios.length && !cap.ratios.includes(currentRatio)
                ? defaultVideoRatioForModel(bare)
                : currentRatio;
        setVquality(nextVquality);
        setVideoSize(computeVideoSize(nextVquality, nextRatio));
        if (bare) {
            setVideoSeconds((prev) => clampSecondsToModel(bare, prev));
        }
    };

    const handleVideoParamChange = (
        key: "vquality" | "size" | "videoSeconds" | "videoGenerateAudio" | "videoWatermark" | "videoMode",
        value: string,
    ) => {
        if (key === "vquality") {
            setVquality(value);
            setVideoSize((prevSize) => computeVideoSize(value, inferVideoRatio(prevSize || "9:16")));
        } else if (key === "size") {
            setVideoSize(value);
        } else if (key === "videoSeconds") {
            setVideoSeconds(value);
        } else if (key === "videoGenerateAudio") {
            setVideoGenerateAudio(value);
        } else if (key === "videoWatermark") {
            setVideoWatermark(value);
        } else if (key === "videoMode") {
            setVideoMode(value);
        }
    };

    const handleImageModelChange = (nextModel: string) => {
        setImageModel(nextModel);
        setImageSize((prevSize) => normalizeImageSizeForModel(nextModel, prevSize));
    };

    const handleImageParamChange = (
        key: "quality" | "size" | "count" | "background",
        value: string,
    ) => {
        if (key === "quality") setImageQuality(value);
        else if (key === "size") setImageSize(value);
        else if (key === "count") setImageCount(value);
        else if (key === "background") setImageBackground(value);
    };

    const isImageMode = activeKind === "image";
    const activeMembers = isImageMode ? memberImages : memberVideos;
    const activeCategorized = isImageMode ? categorizedImages : categorizedVideos;

    const targetNodes = useMemo(() => {
        if (!includeCompleted) return activeCategorized.pending;
        return sortNodesVisually([...activeCategorized.pending, ...activeCategorized.completed]);
    }, [activeCategorized.completed, activeCategorized.pending, includeCompleted]);

    const previewVideoConfig: AiConfig = useMemo(
        () => ({
            ...effectiveConfig,
            model: videoModel || effectiveConfig.model,
            videoModel: videoModel || effectiveConfig.videoModel,
            vquality,
            size: videoSize,
            videoSeconds,
            videoGenerateAudio,
            videoWatermark,
            videoMode,
        }),
        [effectiveConfig, videoModel, vquality, videoSize, videoSeconds, videoGenerateAudio, videoWatermark, videoMode],
    );

    const previewImageConfig: AiConfig = useMemo(
        () => ({
            ...effectiveConfig,
            model: imageModel || effectiveConfig.model,
            imageModel: imageModel || effectiveConfig.imageModel,
            quality: imageQuality,
            size: imageSize,
            background: imageBackground,
            count: imageCount,
        }),
        [effectiveConfig, imageModel, imageQuality, imageSize, imageBackground, imageCount],
    );

    const bareVideoModel = modelOptionName(videoModel || effectiveConfig.videoModel || effectiveConfig.model);
    const videoCapability = useMemo(() => videoModelCapability(bareVideoModel), [bareVideoModel, catalogVersion]);
    const videoModelDisplayName = modelOptionLabel(previewVideoConfig, videoModel) || bareVideoModel || "默认视频模型";

    const bareImageModel = modelOptionName(imageModel || effectiveConfig.imageModel || effectiveConfig.model);
    const imageModelDisplayName = modelOptionLabel(previewImageConfig, imageModel) || bareImageModel || "默认图片模型";

    const videoParamParts = [
        videoResolutionLabel(vquality),
        videoSizeLabel(videoSize),
        videoSecondsLabel(videoSeconds, videoCapability),
    ];
    if (videoCapability) {
        videoParamParts.push(videoGenerateAudio === "false" ? "无声" : "有声");
    } else {
        videoParamParts.push(videoModeLabel(videoMode));
    }
    const videoParamsSummary = videoParamParts.filter(Boolean).join(" · ");

    const parsedImageCount = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(imageCount)) || 1)));
    const imageParamParts = [
        imageSizeLabel(imageSize),
        imageQuality !== "auto" ? imageQualityLabel(imageQuality) : "",
        imageBackground === "transparent" ? "透明背景" : "",
        `${parsedImageCount} 张/节点`,
    ];
    const imageParamsSummary = imageParamParts.filter(Boolean).join(" · ");

    const activeModelDisplayName = isImageMode ? imageModelDisplayName : videoModelDisplayName;
    const activeParamsSummary = isImageMode ? imageParamsSummary : videoParamsSummary;
    const unitNoun = isImageMode ? "图片" : "视频";
    const unitMeasure = isImageMode ? "张" : "个";

    const visibleTargets = showAllTargets ? targetNodes : targetNodes.slice(0, INITIAL_LIST_LIMIT);

    const handleConfirm = () => {
        if (!group || !targetNodes.length) return;
        if (isImageMode) {
            onConfirm({
                kind: "image",
                groupId: group.id,
                targetNodeIds: targetNodes.map((n) => n.id),
                model: imageModel,
                quality: imageQuality,
                size: imageSize,
                background: imageBackground,
                count: String(parsedImageCount),
            });
            return;
        }
        onConfirm({
            kind: "video",
            groupId: group.id,
            targetNodeIds: targetNodes.map((n) => n.id),
            model: videoModel,
            vquality,
            size: videoSize,
            videoSeconds,
            videoGenerateAudio,
            videoWatermark,
            videoMode,
        });
    };

    const modalTitleText = hasBothKinds
        ? "组内一键批量生成确认"
        : isImageMode
          ? "组内图片一键生成确认"
          : "组内视频一键生成确认";

    return (
        <Modal
            open={open && Boolean(group)}
            onCancel={onClose}
            width={720}
            centered
            title={
                <div className="flex items-center gap-2">
                    <Sparkles className="size-4.5 text-amber-500" />
                    <span>{modalTitleText}</span>
                    {group?.title ? (
                        <Tag className="!m-0 max-w-[280px] truncate">{group.title}</Tag>
                    ) : null}
                </div>
            }
            footer={
                <div className="flex items-center justify-between gap-3">
                    <div className="text-xs opacity-65">
                        {isImageMode
                            ? "将并发提交（最多 3 个同时生成），每张图片独立展示进度"
                            : "将按顺序自动提交至生成队列，每个视频独立展示进度"}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={targetNodes.length === 0}
                            icon={<Sparkles className="size-4" />}
                            onClick={handleConfirm}
                        >
                            {targetNodes.length > 0
                                ? `确认一键生成 (${targetNodes.length} ${unitMeasure}${unitNoun})`
                                : `暂无可生成的${unitNoun}`}
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="flex flex-col gap-3.5 pt-1" data-canvas-no-zoom>
                {hasBothKinds ? (
                    <div className="flex items-center justify-between gap-2">
                        <Segmented
                            value={activeKind}
                            onChange={(val) => handleKindSwitch(val as BatchTargetKind)}
                            options={[
                                {
                                    value: "image",
                                    label: (
                                        <span className="inline-flex items-center gap-1.5">
                                            <ImageIcon className="size-3.5" />
                                            图片节点 ({memberImages.length})
                                        </span>
                                    ),
                                },
                                {
                                    value: "video",
                                    label: (
                                        <span className="inline-flex items-center gap-1.5">
                                            <Clapperboard className="size-3.5" />
                                            视频节点 ({memberVideos.length})
                                        </span>
                                    ),
                                },
                            ]}
                        />
                        <span className="text-xs opacity-60">该组同时包含图片与视频，可分别批量生成</span>
                    </div>
                ) : null}

                {/* Clean theme-aware confirmation summary card */}
                <div
                    className="rounded-xl border px-4 py-3.5"
                    style={{
                        background:
                            targetNodes.length > 0
                                ? colorTheme === "dark"
                                    ? "rgba(255, 255, 255, 0.04)"
                                    : "#faf8f5"
                                : colorTheme === "dark"
                                  ? "rgba(245, 158, 11, 0.08)"
                                  : "#fffbeb",
                        borderColor:
                            targetNodes.length > 0
                                ? colorTheme === "dark"
                                    ? "rgba(255, 255, 255, 0.1)"
                                    : "#e7e2da"
                                : colorTheme === "dark"
                                  ? "rgba(245, 158, 11, 0.28)"
                                  : "#fde68a",
                        color: theme.node.text,
                    }}
                >
                    <div className="flex items-start gap-2.5">
                        <div
                            className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg"
                            style={{
                                background:
                                    targetNodes.length > 0
                                        ? colorTheme === "dark"
                                            ? "rgba(245, 158, 11, 0.16)"
                                            : "rgba(245, 158, 11, 0.12)"
                                        : "rgba(245, 158, 11, 0.18)",
                                color: colorTheme === "dark" ? "#fbbf24" : "#d97706",
                            }}
                        >
                            {targetNodes.length > 0 ? (
                                <Sparkles className="size-4" />
                            ) : (
                                <AlertCircle className="size-4" />
                            )}
                        </div>
                        <div className="min-w-0 flex-1">
                            {targetNodes.length > 0 ? (
                                <div className="text-[14px] leading-7">
                                    <span>是否使用</span>
                                    <span
                                        className="mx-1.5 inline-flex items-center rounded-md px-2 py-0.5 text-[13px] font-semibold leading-5"
                                        style={{
                                            background:
                                                colorTheme === "dark"
                                                    ? "rgba(245, 158, 11, 0.16)"
                                                    : "rgba(245, 158, 11, 0.12)",
                                            color: colorTheme === "dark" ? "#fbbf24" : "#b45309",
                                        }}
                                    >
                                        {activeModelDisplayName}
                                    </span>
                                    <span>模型，</span>
                                    <span
                                        className="mx-1.5 inline-flex items-center rounded-md px-2 py-0.5 text-[13px] font-medium leading-5"
                                        style={{
                                            background:
                                                colorTheme === "dark"
                                                    ? "rgba(255, 255, 255, 0.08)"
                                                    : "rgba(15, 23, 42, 0.06)",
                                            color: theme.node.text,
                                        }}
                                    >
                                        {activeParamsSummary}
                                    </span>
                                    <span>参数，一键生成以下</span>
                                    <span
                                        className="mx-1.5 inline-flex items-center rounded-md px-2 py-0.5 text-[13px] font-semibold leading-5"
                                        style={{
                                            background:
                                                colorTheme === "dark"
                                                    ? "rgba(16, 185, 129, 0.18)"
                                                    : "rgba(16, 185, 129, 0.12)",
                                            color: colorTheme === "dark" ? "#34d399" : "#047857",
                                        }}
                                    >
                                        {targetNodes.length} {unitMeasure}
                                    </span>
                                    <span>{unitNoun}？</span>
                                </div>
                            ) : (
                                <div className="text-sm font-medium leading-6">
                                    当前组内没有待生成的{unitNoun}节点，请确认节点已填写提示词，或勾选下方重新生成已完成{unitNoun}。
                                </div>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                                <span
                                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5"
                                    style={{
                                        background:
                                            colorTheme === "dark"
                                                ? "rgba(255, 255, 255, 0.06)"
                                                : "rgba(15, 23, 42, 0.05)",
                                        color: theme.node.muted,
                                    }}
                                >
                                    <span className="size-1.5 rounded-full bg-neutral-400" />
                                    组内共 {activeMembers.length} {unitMeasure}{unitNoun}
                                </span>
                                <span
                                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium"
                                    style={{
                                        background:
                                            colorTheme === "dark"
                                                ? "rgba(16, 185, 129, 0.14)"
                                                : "rgba(16, 185, 129, 0.1)",
                                        color: colorTheme === "dark" ? "#34d399" : "#047857",
                                    }}
                                >
                                    <span className="size-1.5 rounded-full bg-emerald-500" />
                                    本次待提交 {targetNodes.length} {unitMeasure}
                                </span>
                                {activeCategorized.running.length > 0 ? (
                                    <span
                                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5"
                                        style={{
                                            background:
                                                colorTheme === "dark"
                                                    ? "rgba(59, 130, 246, 0.14)"
                                                    : "rgba(59, 130, 246, 0.1)",
                                            color: colorTheme === "dark" ? "#60a5fa" : "#1d4ed8",
                                        }}
                                    >
                                        <span className="size-1.5 rounded-full bg-blue-500" />
                                        跳过生成中 {activeCategorized.running.length} {unitMeasure}
                                    </span>
                                ) : null}
                                {activeCategorized.completed.length > 0 ? (
                                    <span
                                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5"
                                        style={{
                                            background:
                                                colorTheme === "dark"
                                                    ? "rgba(255, 255, 255, 0.06)"
                                                    : "rgba(15, 23, 42, 0.05)",
                                            color: theme.node.muted,
                                        }}
                                    >
                                        <span className="size-1.5 rounded-full bg-neutral-400" />
                                        已生成 {activeCategorized.completed.length} {unitMeasure}
                                    </span>
                                ) : null}
                                {activeCategorized.noPrompt.length > 0 ? (
                                    <span
                                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5"
                                        style={{
                                            background:
                                                colorTheme === "dark"
                                                    ? "rgba(245, 158, 11, 0.14)"
                                                    : "rgba(245, 158, 11, 0.12)",
                                            color: colorTheme === "dark" ? "#fbbf24" : "#b45309",
                                        }}
                                    >
                                        <span className="size-1.5 rounded-full bg-amber-500" />
                                        无提示词跳过 {activeCategorized.noPrompt.length} {unitMeasure}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Model & Parameter selector (unified override for all submitted nodes) */}
                <div className="rounded-xl border border-neutral-500/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="text-xs font-medium opacity-75">生成模型：</span>
                            {isImageMode ? (
                                <ModelPicker
                                    config={previewImageConfig}
                                    value={imageModel}
                                    onChange={handleImageModelChange}
                                    capability="image"
                                    onMissingConfig={() => openConfigDialog(true)}
                                    className="max-w-[260px]"
                                />
                            ) : (
                                <ModelPicker
                                    config={previewVideoConfig}
                                    value={videoModel}
                                    onChange={handleVideoModelChange}
                                    capability="video"
                                    onMissingConfig={() => openConfigDialog(true)}
                                    className="max-w-[260px]"
                                />
                            )}
                        </div>
                        <Button
                            size="small"
                            type="text"
                            icon={<Settings2 className="size-3.5" />}
                            onClick={() => setSettingsExpanded((prev) => !prev)}
                        >
                            <span className="inline-flex items-center gap-1 text-xs">
                                {activeParamsSummary}
                                {settingsExpanded ? (
                                    <ChevronUp className="size-3.5" />
                                ) : (
                                    <ChevronDown className="size-3.5" />
                                )}
                            </span>
                        </Button>
                    </div>

                    {settingsExpanded ? (
                        <div className="mt-3 border-t border-neutral-500/15 pt-3">
                            {isImageMode ? (
                                <ImageSettingsPanel
                                    config={previewImageConfig}
                                    onConfigChange={handleImageParamChange}
                                    theme={theme}
                                    showTitle={false}
                                    className="space-y-3"
                                    maxCount={4}
                                    quickCount={4}
                                />
                            ) : (
                                <VideoSettingsPanel
                                    config={previewVideoConfig}
                                    onConfigChange={handleVideoParamChange}
                                    theme={theme}
                                    showTitle={false}
                                    layout="wide"
                                    className="space-y-3"
                                />
                            )}
                        </div>
                    ) : null}
                </div>

                {activeCategorized.completed.length > 0 ? (
                    <div className="px-0.5">
                        <Checkbox
                            checked={includeCompleted}
                            onChange={(event) => setIncludeCompleted(event.target.checked)}
                        >
                            <span className="text-xs">
                                同时重新生成组内已完成的 {activeCategorized.completed.length} {unitMeasure}{unitNoun}（将覆盖原{unitNoun}内容）
                            </span>
                        </Checkbox>
                    </div>
                ) : null}

                {/* Target node list */}
                {targetNodes.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-xs opacity-70">
                            <span className="inline-flex items-center gap-1.5">
                                {isImageMode ? (
                                    <ImageIcon className="size-3.5" />
                                ) : (
                                    <Clapperboard className="size-3.5" />
                                )}
                                待提交{unitNoun}清单（共 {targetNodes.length} {unitMeasure}）
                            </span>
                            {targetNodes.length > INITIAL_LIST_LIMIT ? (
                                <Button
                                    type="link"
                                    size="small"
                                    className="!h-5 !px-1 !text-xs"
                                    onClick={() => setShowAllTargets((prev) => !prev)}
                                >
                                    {showAllTargets
                                        ? `收起到前 ${INITIAL_LIST_LIMIT} ${unitMeasure}`
                                        : `展开全部 ${targetNodes.length} ${unitMeasure}`}
                                </Button>
                            ) : null}
                        </div>
                        <div className="thin-scrollbar max-h-[260px] space-y-1.5 overflow-y-auto rounded-lg border border-neutral-500/20 p-2">
                            {visibleTargets.map((node, index) => {
                                const refCount = refCountByNodeId.get(node.id) || 0;
                                const isRegenerate = Boolean(node.metadata?.content);
                                return (
                                    <div
                                        key={node.id}
                                        className="rounded-md border border-neutral-500/15 bg-neutral-500/[0.04] px-2.5 py-1.5"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex min-w-0 items-center gap-1.5">
                                                <span className="inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded bg-amber-500/15 px-1 text-[11px] font-medium text-amber-500">
                                                    #{index + 1}
                                                </span>
                                                <span className="truncate text-xs font-medium">
                                                    {node.title || `${unitNoun} ${index + 1}`}
                                                </span>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-1">
                                                {refCount > 0 ? (
                                                    <Tag color="green" className="!m-0 !text-[10px]">
                                                        <span className="inline-flex items-center gap-0.5">
                                                            <Link2 className="size-2.5" />
                                                            {refCount} 个参考素材
                                                        </span>
                                                    </Tag>
                                                ) : null}
                                                {isRegenerate ? (
                                                    <Tag color="orange" className="!m-0 !text-[10px]">
                                                        重新生成
                                                    </Tag>
                                                ) : null}
                                            </div>
                                        </div>
                                        <div className="mt-1 line-clamp-1 text-[11px] opacity-65">
                                            {(node.metadata?.prompt || "").replace(/\s+/g, " ").trim()}
                                        </div>
                                    </div>
                                );
                            })}
                            {!showAllTargets && targetNodes.length > INITIAL_LIST_LIMIT ? (
                                <div className="py-1.5 text-center">
                                    <Button
                                        type="link"
                                        size="small"
                                        onClick={() => setShowAllTargets(true)}
                                    >
                                        还有 {targetNodes.length - INITIAL_LIST_LIMIT} {unitMeasure}{unitNoun}，点击展开全部
                                    </Button>
                                </div>
                            ) : null}
                        </div>
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
