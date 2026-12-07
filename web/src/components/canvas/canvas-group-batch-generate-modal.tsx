import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button, Checkbox, Modal, Tag } from "antd";
import { AlertCircle, ChevronDown, ChevronUp, Clapperboard, Link2, Settings2, Sparkles } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { VideoSettingsPanel, videoModeLabel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@/components/video-settings-panel";
import { clampSecondsToModel, defaultVideoRatioForModel, defaultVideoSecondsForModel, videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import { canvasThemes } from "@/lib/canvas-theme";
import { hasResumableVideoTask } from "@/lib/canvas/canvas-generation-helpers";
import { computeVideoSize, inferVideoRatio } from "@/lib/media-size";
import { modelCatalogVersion, subscribeModelCatalog } from "@/services/api/model-catalog";
import { defaultConfig, modelOptionLabel, modelOptionName, resolveModelForCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

export type GroupBatchGeneratePayload = {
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

function isNodeRunningOrQueued(node: CanvasNodeData): boolean {
    const status = node.metadata?.status;
    return status === "loading" || status === "pending" || hasResumableVideoTask(node);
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

    const [model, setModel] = useState("");
    const [vquality, setVquality] = useState("720");
    const [size, setSize] = useState("720x1280");
    const [videoSeconds, setVideoSeconds] = useState("15");
    const [videoGenerateAudio, setVideoGenerateAudio] = useState("true");
    const [videoWatermark, setVideoWatermark] = useState("false");
    const [videoMode, setVideoMode] = useState("frames");
    const [includeCompleted, setIncludeCompleted] = useState(false);
    const [settingsExpanded, setSettingsExpanded] = useState(false);
    const [showAllVideos, setShowAllVideos] = useState(false);

    const memberVideos = useMemo(() => {
        if (!group) return [];
        const raw = nodes.filter(
            (node) => node.type === CanvasNodeType.Video && node.metadata?.groupId === group.id,
        );
        return sortNodesVisually(raw);
    }, [group, nodes]);

    const refCountByNodeId = useMemo(() => {
        const map = new Map<string, number>();
        for (const conn of connections) {
            map.set(conn.toNodeId, (map.get(conn.toNodeId) || 0) + 1);
        }
        return map;
    }, [connections]);

    const categorized = useMemo(() => {
        const running: CanvasNodeData[] = [];
        const noPrompt: CanvasNodeData[] = [];
        const completed: CanvasNodeData[] = [];
        const pending: CanvasNodeData[] = [];

        for (const node of memberVideos) {
            if (isNodeRunningOrQueued(node)) {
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

    // Initialize model & parameters from the group's first video node (or global defaults) each time the modal opens.
    useEffect(() => {
        if (!open || !group) return;
        const sample = categorized.pending[0] || memberVideos[0];
        const initialModel =
            sample?.metadata?.model ||
            effectiveConfig.videoModel ||
            resolveModelForCapability(effectiveConfig, undefined, "video");
        const bare = modelOptionName(initialModel);
        const cap = videoModelCapability(bare);
        const initVquality =
            sample?.metadata?.vquality ||
            (bare ? videoModelDefaultResolution(bare) : undefined) ||
            effectiveConfig.vquality ||
            defaultConfig.vquality;
        const rawRatio = inferVideoRatio(
            sample?.metadata?.size || (bare ? defaultVideoRatioForModel(bare) : "9:16"),
        );
        const safeRatio = cap && cap.ratios.length && !cap.ratios.includes(rawRatio)
            ? defaultVideoRatioForModel(bare)
            : rawRatio;
        const initSize = computeVideoSize(initVquality, safeRatio);
        const rawSeconds =
            sample?.metadata?.seconds ||
            (bare ? defaultVideoSecondsForModel(bare) : effectiveConfig.videoSeconds || defaultConfig.videoSeconds);
        const initSeconds = bare ? clampSecondsToModel(bare, rawSeconds) : rawSeconds;

        setModel(initialModel);
        setVquality(initVquality);
        setSize(initSize);
        setVideoSeconds(initSeconds);
        setVideoGenerateAudio(
            sample?.metadata?.generateAudio || effectiveConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        );
        setVideoWatermark(
            sample?.metadata?.watermark || effectiveConfig.videoWatermark || defaultConfig.videoWatermark,
        );
        setVideoMode(sample?.metadata?.videoMode || effectiveConfig.videoMode || defaultConfig.videoMode);
        setIncludeCompleted(false);
        setSettingsExpanded(false);
        setShowAllVideos(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, group?.id]);

    const handleModelChange = (nextModel: string) => {
        setModel(nextModel);
        const bare = modelOptionName(nextModel);
        const cap = videoModelCapability(bare);
        const nextVquality = (bare ? videoModelDefaultResolution(bare) : undefined) || vquality || "720";
        const currentRatio = inferVideoRatio(size || "9:16");
        const nextRatio =
            cap && cap.ratios.length && !cap.ratios.includes(currentRatio)
                ? defaultVideoRatioForModel(bare)
                : currentRatio;
        setVquality(nextVquality);
        setSize(computeVideoSize(nextVquality, nextRatio));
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
            setSize((prevSize) => computeVideoSize(value, inferVideoRatio(prevSize || "9:16")));
        } else if (key === "size") {
            setSize(value);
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

    const targetNodes = useMemo(() => {
        if (!includeCompleted) return categorized.pending;
        return sortNodesVisually([...categorized.pending, ...categorized.completed]);
    }, [categorized.completed, categorized.pending, includeCompleted]);

    const previewConfig: AiConfig = useMemo(
        () => ({
            ...effectiveConfig,
            model: model || effectiveConfig.model,
            videoModel: model || effectiveConfig.videoModel,
            vquality,
            size,
            videoSeconds,
            videoGenerateAudio,
            videoWatermark,
            videoMode,
        }),
        [effectiveConfig, model, vquality, size, videoSeconds, videoGenerateAudio, videoWatermark, videoMode],
    );

    const bareModel = modelOptionName(model || effectiveConfig.videoModel || effectiveConfig.model);
    const capability = useMemo(() => videoModelCapability(bareModel), [bareModel, catalogVersion]);
    const modelDisplayName = modelOptionLabel(previewConfig, model) || bareModel || "默认视频模型";

    const paramParts = [
        videoResolutionLabel(vquality),
        videoSizeLabel(size),
        videoSecondsLabel(videoSeconds, capability),
    ];
    if (capability) {
        paramParts.push(videoGenerateAudio === "false" ? "无声" : "有声");
    } else {
        paramParts.push(videoModeLabel(videoMode));
    }
    const paramsSummary = paramParts.filter(Boolean).join(" · ");

    const visibleTargets = showAllVideos ? targetNodes : targetNodes.slice(0, INITIAL_LIST_LIMIT);

    const handleConfirm = () => {
        if (!group || !targetNodes.length) return;
        onConfirm({
            groupId: group.id,
            targetNodeIds: targetNodes.map((n) => n.id),
            model,
            vquality,
            size,
            videoSeconds,
            videoGenerateAudio,
            videoWatermark,
            videoMode,
        });
    };

    return (
        <Modal
            open={open && Boolean(group)}
            onCancel={onClose}
            width={720}
            centered
            title={
                <div className="flex items-center gap-2">
                    <Sparkles className="size-4.5 text-amber-500" />
                    <span>组内视频一键生成确认</span>
                    {group?.title ? (
                        <Tag className="!m-0 max-w-[280px] truncate">{group.title}</Tag>
                    ) : null}
                </div>
            }
            footer={
                <div className="flex items-center justify-between gap-3">
                    <div className="text-xs opacity-65">
                        将按顺序自动提交至生成队列，每个视频独立展示进度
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
                                ? `确认一键生成 (${targetNodes.length} 个视频)`
                                : "暂无可生成的视频"}
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="flex flex-col gap-3.5 pt-1" data-canvas-no-zoom>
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
                                        {modelDisplayName}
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
                                        {paramsSummary}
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
                                        {targetNodes.length} 个
                                    </span>
                                    <span>视频？</span>
                                </div>
                            ) : (
                                <div className="text-sm font-medium leading-6">
                                    当前组内没有待生成的视频节点，请确认节点已填写提示词，或勾选下方重新生成已完成视频。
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
                                    组内共 {memberVideos.length} 个视频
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
                                    本次待提交 {targetNodes.length} 个
                                </span>
                                {categorized.running.length > 0 ? (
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
                                        跳过生成中 {categorized.running.length} 个
                                    </span>
                                ) : null}
                                {categorized.completed.length > 0 ? (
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
                                        已生成 {categorized.completed.length} 个
                                    </span>
                                ) : null}
                                {categorized.noPrompt.length > 0 ? (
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
                                        无提示词跳过 {categorized.noPrompt.length} 个
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Model & Parameter selector (unified override for all submitted videos) */}
                <div className="rounded-xl border border-neutral-500/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="text-xs font-medium opacity-75">生成模型：</span>
                            <ModelPicker
                                config={previewConfig}
                                value={model}
                                onChange={handleModelChange}
                                capability="video"
                                onMissingConfig={() => openConfigDialog(true)}
                                className="max-w-[260px]"
                            />
                        </div>
                        <Button
                            size="small"
                            type="text"
                            icon={<Settings2 className="size-3.5" />}
                            onClick={() => setSettingsExpanded((prev) => !prev)}
                        >
                            <span className="inline-flex items-center gap-1 text-xs">
                                {paramsSummary}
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
                            <VideoSettingsPanel
                                config={previewConfig}
                                onConfigChange={handleVideoParamChange}
                                theme={theme}
                                showTitle={false}
                                layout="wide"
                                className="space-y-3"
                            />
                        </div>
                    ) : null}
                </div>

                {categorized.completed.length > 0 ? (
                    <div className="px-0.5">
                        <Checkbox
                            checked={includeCompleted}
                            onChange={(event) => setIncludeCompleted(event.target.checked)}
                        >
                            <span className="text-xs">
                                同时重新生成组内已完成的 {categorized.completed.length} 个视频（将覆盖原视频内容）
                            </span>
                        </Checkbox>
                    </div>
                ) : null}

                {/* Target video list */}
                {targetNodes.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-xs opacity-70">
                            <span className="inline-flex items-center gap-1.5">
                                <Clapperboard className="size-3.5" />
                                待提交视频清单（共 {targetNodes.length} 个）
                            </span>
                            {targetNodes.length > INITIAL_LIST_LIMIT ? (
                                <Button
                                    type="link"
                                    size="small"
                                    className="!h-5 !px-1 !text-xs"
                                    onClick={() => setShowAllVideos((prev) => !prev)}
                                >
                                    {showAllVideos
                                        ? `收起到前 ${INITIAL_LIST_LIMIT} 个`
                                        : `展开全部 ${targetNodes.length} 个`}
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
                                                    {node.title || `视频 ${index + 1}`}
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
                            {!showAllVideos && targetNodes.length > INITIAL_LIST_LIMIT ? (
                                <div className="py-1.5 text-center">
                                    <Button
                                        type="link"
                                        size="small"
                                        onClick={() => setShowAllVideos(true)}
                                    >
                                        还有 {targetNodes.length - INITIAL_LIST_LIMIT} 个视频，点击展开全部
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
