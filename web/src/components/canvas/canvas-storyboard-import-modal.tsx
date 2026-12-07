import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { Alert, Button, Empty, Input, InputNumber, Modal, Segmented, Select, Tag, Tooltip } from "antd";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clapperboard, FileText, Link2, Settings2, Sparkles, Upload } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { VideoSettingsPanel, videoModeLabel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@/components/video-settings-panel";
import { clampSecondsToModel, defaultVideoRatioForModel, defaultVideoSecondsForModel, videoModelCapability, videoModelDefaultResolution } from "@/config/video-models";
import { canvasThemes } from "@/lib/canvas-theme";
import {
    analyzeStoryboardMentions,
    parseStoryboardMarkdown,
    type ParsedStoryboardDocument,
    type ParsedStoryboardSegment,
    type StoryboardTitleMode,
} from "@/lib/canvas/storyboard-markdown";
import { computeVideoSize, inferVideoRatio } from "@/lib/media-size";
import { modelCatalogVersion, subscribeModelCatalog } from "@/services/api/model-catalog";
import { defaultConfig, modelOptionName, resolveModelForCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasNodeData } from "@/types/canvas";

export type StoryboardImportConfirmPayload = {
    groupTitle: string;
    segments: ParsedStoryboardSegment[];
    selectedNodeIdByKey: Record<string, string>;
    columns: number;
    titleMode: StoryboardTitleMode;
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
    nodes: CanvasNodeData[];
    effectiveConfig: AiConfig;
    onClose: () => void;
    onConfirm: (payload: StoryboardImportConfirmPayload) => void;
};

const INITIAL_PREVIEW_LIMIT = 40;

export function CanvasStoryboardImportModal({ open, nodes, effectiveConfig, onClose, onConfirm }: Props) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const catalogVersion = useSyncExternalStore(subscribeModelCatalog, modelCatalogVersion, modelCatalogVersion);

    const [fileName, setFileName] = useState("");
    const [rawContent, setRawContent] = useState("");
    const [dragOver, setDragOver] = useState(false);
    const [readError, setReadError] = useState<string | null>(null);

    const [groupTitle, setGroupTitle] = useState("");
    const [rangeStart, setRangeStart] = useState(1);
    const [rangeEnd, setRangeEnd] = useState(1);
    const [columns, setColumns] = useState(10);
    const [titleMode, setTitleMode] = useState<StoryboardTitleMode>("heading");
    const [selectedNodeIdByKey, setSelectedNodeIdByKey] = useState<Record<string, string>>({});
    const [showAllPreview, setShowAllPreview] = useState(false);
    const [showAllUnmatched, setShowAllUnmatched] = useState(false);

    const [videoModel, setVideoModel] = useState("");
    const [vquality, setVquality] = useState("720");
    const [videoSize, setVideoSize] = useState("720x1280");
    const [videoSeconds, setVideoSeconds] = useState("15");
    const [videoGenerateAudio, setVideoGenerateAudio] = useState("true");
    const [videoWatermark, setVideoWatermark] = useState("false");
    const [videoMode, setVideoMode] = useState("frames");
    const [videoSettingsOpen, setVideoSettingsOpen] = useState(false);

    useEffect(() => {
        if (!open) return;
        setReadError(null);
        setDragOver(false);
    }, [open]);

    const parsed: ParsedStoryboardDocument | null = useMemo(() => {
        if (!rawContent) return null;
        return parseStoryboardMarkdown(rawContent, fileName);
    }, [rawContent, fileName]);

    const totalCount = parsed?.segments.length ?? 0;

    useEffect(() => {
        if (!parsed) return;
        setGroupTitle(parsed.documentTitle || "分镜导入");
        setRangeStart(1);
        setRangeEnd(Math.max(1, parsed.segments.length));
        setSelectedNodeIdByKey({});
        setShowAllPreview(false);
        setShowAllUnmatched(false);

        const initialModel =
            effectiveConfig.videoModel || resolveModelForCapability(effectiveConfig, undefined, "video");
        const bare = modelOptionName(initialModel);
        const cap = videoModelCapability(bare);
        const initVquality =
            (bare ? videoModelDefaultResolution(bare) : undefined) ||
            effectiveConfig.vquality ||
            defaultConfig.vquality;
        const firstSeg = parsed.segments[0];
        const rawRatio = firstSeg?.ratio || (bare ? defaultVideoRatioForModel(bare) : "9:16");
        const safeRatio =
            cap && cap.ratios.length && !cap.ratios.includes(rawRatio)
                ? defaultVideoRatioForModel(bare)
                : rawRatio;
        const rawSeconds =
            firstSeg?.seconds !== undefined
                ? String(firstSeg.seconds)
                : bare
                  ? defaultVideoSecondsForModel(bare)
                  : effectiveConfig.videoSeconds || defaultConfig.videoSeconds;

        setVideoModel(initialModel);
        setVquality(initVquality);
        setVideoSize(computeVideoSize(initVquality, safeRatio));
        setVideoSeconds(bare ? clampSecondsToModel(bare, rawSeconds) : rawSeconds);
        setVideoGenerateAudio(effectiveConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio);
        setVideoWatermark(effectiveConfig.videoWatermark || defaultConfig.videoWatermark);
        setVideoMode(effectiveConfig.videoMode || defaultConfig.videoMode);
        setVideoSettingsOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [parsed]);

    const handleVideoModelChange = (nextModel: string) => {
        setVideoModel(nextModel);
        const bare = modelOptionName(nextModel);
        const cap = videoModelCapability(bare);
        const nextVquality = (bare ? videoModelDefaultResolution(bare) : undefined) || vquality || "720";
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
            setVideoSize((prev) => computeVideoSize(value, inferVideoRatio(prev || "9:16")));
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

    const previewConfig: AiConfig = useMemo(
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

    const bareVideoModel = modelOptionName(videoModel || effectiveConfig.videoModel || effectiveConfig.model);
    const videoCapability = useMemo(() => videoModelCapability(bareVideoModel), [bareVideoModel, catalogVersion]);
    const videoParamsLabel = [
        videoResolutionLabel(vquality),
        videoSizeLabel(videoSize),
        videoSecondsLabel(videoSeconds, videoCapability),
        ...(videoCapability ? [] : [videoModeLabel(videoMode)]),
    ]
        .filter(Boolean)
        .join(" · ");

    const selectedSegments = useMemo(() => {
        if (!parsed || !parsed.segments.length) return [];
        const safeStart = Math.max(1, Math.min(rangeStart, parsed.segments.length));
        const safeEnd = Math.max(safeStart, Math.min(rangeEnd, parsed.segments.length));
        return parsed.segments.slice(safeStart - 1, safeEnd);
    }, [parsed, rangeStart, rangeEnd]);

    const mentionSummary = useMemo(
        () => analyzeStoryboardMentions(selectedSegments, nodes),
        [selectedSegments, nodes],
    );

    const resolvedSelectedNodeIdByKey = useMemo(() => {
        const next: Record<string, string> = {};
        for (const asset of mentionSummary.matchedAssets) {
            const explicit = selectedNodeIdByKey[asset.mentionKey];
            if (explicit && asset.candidates.some((c) => c.nodeId === explicit)) {
                next[asset.mentionKey] = explicit;
            } else if (asset.candidates.length > 0) {
                next[asset.mentionKey] = asset.candidates[0].nodeId;
            }
        }
        return next;
    }, [mentionSummary.matchedAssets, selectedNodeIdByKey]);

    const loadFile = async (file: File | null | undefined) => {
        if (!file) return;
        setReadError(null);
        try {
            const text = await file.text();
            if (!text.trim()) {
                setReadError("所选文件为空，请选择包含分镜内容的 Markdown 文件。");
                return;
            }
            setFileName(file.name);
            setRawContent(text);
        } catch (err) {
            setReadError(err instanceof Error ? err.message : "读取文件失败，请重试。");
        }
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        setDragOver(false);
        const file = event.dataTransfer.files?.[0];
        void loadFile(file);
    };

    const handleReset = () => {
        setFileName("");
        setRawContent("");
        setReadError(null);
        setGroupTitle("");
        setSelectedNodeIdByKey({});
        setShowAllPreview(false);
        setShowAllUnmatched(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleConfirm = () => {
        if (!selectedSegments.length) return;
        onConfirm({
            groupTitle: groupTitle.trim() || parsed?.documentTitle || "分镜导入",
            segments: selectedSegments,
            selectedNodeIdByKey: resolvedSelectedNodeIdByKey,
            columns: Math.max(1, Math.min(20, columns || 10)),
            titleMode,
            model: videoModel,
            vquality,
            size: videoSize,
            videoSeconds,
            videoGenerateAudio,
            videoWatermark,
            videoMode,
        });
    };

    const visibleSegments = showAllPreview
        ? selectedSegments
        : selectedSegments.slice(0, INITIAL_PREVIEW_LIMIT);
    const visibleUnmatched = showAllUnmatched
        ? mentionSummary.unmatchedAssets
        : mentionSummary.unmatchedAssets.slice(0, 18);

    const rowCount = selectedSegments.length ? Math.ceil(selectedSegments.length / Math.max(1, Math.min(20, columns || 10))) : 0;

    return (
        <Modal
            open={open}
            onCancel={onClose}
            width={780}
            centered
            title={
                <div className="flex items-center gap-2">
                    <Clapperboard className="size-4.5 text-amber-500" />
                    <span>导入分镜 MD 文件</span>
                </div>
            }
            footer={
                <div className="flex items-center justify-between gap-3">
                    <div className="text-xs opacity-65">
                        {selectedSegments.length > 0
                            ? `将创建 1 个分组 + ${selectedSegments.length} 个视频节点（${rowCount} 行 × 每行 ${Math.max(1, Math.min(20, columns || 10))} 列）`
                            : "支持 ## 标题 + ```text 分镜块格式的 Markdown 文件"}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={selectedSegments.length === 0}
                            onClick={handleConfirm}
                            icon={<Sparkles className="size-4" />}
                        >
                            {selectedSegments.length > 0
                                ? `批量创建 ${selectedSegments.length} 个视频节点`
                                : "批量创建视频节点"}
                        </Button>
                    </div>
                </div>
            }
        >
            <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                className="hidden"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    void loadFile(file);
                    event.target.value = "";
                }}
            />

            <div className="flex flex-col gap-3.5 pt-1">
                {!rawContent ? (
                    <div
                        role="button"
                        tabIndex={0}
                        onClick={() => fileInputRef.current?.click()}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                fileInputRef.current?.click();
                            }
                        }}
                        onDragOver={(event) => {
                            event.preventDefault();
                            setDragOver(true);
                        }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={handleDrop}
                        className={`flex cursor-pointer flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed px-6 py-10 text-center transition ${
                            dragOver
                                ? "border-amber-500 bg-amber-500/10"
                                : "border-neutral-400/40 bg-neutral-500/5 hover:border-amber-500/70 hover:bg-amber-500/5"
                        }`}
                    >
                        <div className="grid size-12 place-items-center rounded-full bg-amber-500/15 text-amber-500">
                            <Upload className="size-5" />
                        </div>
                        <div className="text-sm font-medium">点击上传或拖拽分镜 Markdown 文件到此处</div>
                        <div className="max-w-lg text-xs opacity-65">
                            自动按文件中的分段标题与代码块拆分分镜，创建整齐排列的视频节点组，自动连线画布中同名的 @素材 并将提示词内的 @内容 替换为对应引用标签。
                        </div>
                        <div className="text-[11px] opacity-50">支持 .md / .markdown / .txt</div>
                    </div>
                ) : (
                    <>
                        {/* File header bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-500/20 bg-neutral-500/5 px-3 py-2">
                            <div className="flex min-w-0 items-center gap-2">
                                <FileText className="size-4 shrink-0 text-amber-500" />
                                <span className="truncate text-sm font-medium">{fileName || "分镜文件.md"}</span>
                                <Tag color={totalCount > 0 ? "blue" : "red"} className="!m-0">
                                    共解析 {totalCount} 段分镜
                                </Tag>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <Button size="small" onClick={() => fileInputRef.current?.click()}>
                                    重新上传
                                </Button>
                                <Button size="small" type="text" onClick={handleReset}>
                                    清空
                                </Button>
                            </div>
                        </div>

                        {totalCount === 0 ? (
                            <Empty
                                image={Empty.PRESENTED_IMAGE_SIMPLE}
                                description="未识别到分镜段落，请确认文件包含 ## 标题 或 ```text 代码块。"
                            />
                        ) : (
                            <>
                                {/* Configuration controls */}
                                <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-neutral-500/20 p-3 sm:grid-cols-12">
                                    <div className="sm:col-span-5">
                                        <div className="mb-1 text-xs opacity-65">分组名称</div>
                                        <Input
                                            size="small"
                                            value={groupTitle}
                                            onChange={(event) => setGroupTitle(event.target.value)}
                                            placeholder="输入创建后的分组名称"
                                        />
                                    </div>
                                    <div className="sm:col-span-3">
                                        <div className="mb-1 text-xs opacity-65">导入分镜范围</div>
                                        <div className="flex items-center gap-1">
                                            <InputNumber
                                                size="small"
                                                min={1}
                                                max={totalCount}
                                                value={rangeStart}
                                                onChange={(value) => {
                                                    const next = Math.max(1, Math.min(totalCount, Number(value) || 1));
                                                    setRangeStart(next);
                                                    if (next > rangeEnd) setRangeEnd(next);
                                                }}
                                                className="!w-full"
                                            />
                                            <span className="text-xs opacity-50">~</span>
                                            <InputNumber
                                                size="small"
                                                min={rangeStart}
                                                max={totalCount}
                                                value={rangeEnd}
                                                onChange={(value) => {
                                                    const next = Math.max(rangeStart, Math.min(totalCount, Number(value) || totalCount));
                                                    setRangeEnd(next);
                                                }}
                                                className="!w-full"
                                            />
                                        </div>
                                    </div>
                                    <div className="sm:col-span-2">
                                        <div className="mb-1 text-xs opacity-65">每行列数</div>
                                        <InputNumber
                                            size="small"
                                            min={1}
                                            max={20}
                                            value={columns}
                                            onChange={(value) => setColumns(Math.max(1, Math.min(20, Number(value) || 10)))}
                                            className="!w-full"
                                        />
                                    </div>
                                    <div className="sm:col-span-2">
                                        <div className="mb-1 text-xs opacity-65">节点命名</div>
                                        <Segmented
                                            size="small"
                                            block
                                            value={titleMode}
                                            onChange={(value) => setTitleMode(value as StoryboardTitleMode)}
                                            options={[
                                                { label: "标题", value: "heading" },
                                                { label: "编号", value: "sequence" },
                                            ]}
                                        />
                                    </div>
                                </div>

                                {/* Batch video model & capability settings */}
                                <div className="rounded-lg border border-neutral-500/20 p-3" data-canvas-no-zoom>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <span className="text-xs font-medium opacity-75">批量模型与参数：</span>
                                            <ModelPicker
                                                config={previewConfig}
                                                value={videoModel}
                                                onChange={handleVideoModelChange}
                                                capability="video"
                                                onMissingConfig={() => openConfigDialog(true)}
                                                className="max-w-[260px]"
                                            />
                                            <Button
                                                size="small"
                                                type="text"
                                                className="!h-8 !rounded-full !border !px-3"
                                                style={{
                                                    background: theme.node.fill,
                                                    color: theme.node.text,
                                                    borderColor: videoSettingsOpen ? theme.node.text : theme.toolbar.border,
                                                }}
                                                icon={<Settings2 className="size-3.5" />}
                                                onClick={() => setVideoSettingsOpen((prev) => !prev)}
                                            >
                                                <span className="inline-flex items-center gap-1 text-xs">
                                                    {videoParamsLabel}
                                                    {videoSettingsOpen ? (
                                                        <ChevronUp className="size-3.5" />
                                                    ) : (
                                                        <ChevronDown className="size-3.5" />
                                                    )}
                                                </span>
                                            </Button>
                                        </div>
                                        <span className="text-[11px] opacity-55">将统一应用到本次创建的全部视频节点</span>
                                    </div>
                                    {videoSettingsOpen ? (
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

                                {/* Asset matching summary */}
                                <div className="flex flex-col gap-2 rounded-lg border border-neutral-500/20 p-3">
                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                        <span className="inline-flex items-center gap-1 font-medium">
                                            <Link2 className="size-3.5 text-emerald-500" />
                                            画布素材自动匹配：
                                        </span>
                                        <Tag
                                            color={mentionSummary.matchedAssets.length > 0 ? "success" : "default"}
                                            className="!m-0"
                                        >
                                            <span className="inline-flex items-center gap-1">
                                                <CheckCircle2 className="size-3" />
                                                已匹配 {mentionSummary.matchedAssets.length} 个素材（命中 {mentionSummary.totalMatchedOccurrences} 处 @）
                                            </span>
                                        </Tag>
                                        {mentionSummary.duplicateAssets.length > 0 ? (
                                            <Tag color="warning" className="!m-0">
                                                {mentionSummary.duplicateAssets.length} 个重名素材待确认
                                            </Tag>
                                        ) : null}
                                        {mentionSummary.unmatchedAssets.length > 0 ? (
                                            <Tag color="orange" className="!m-0">
                                                <span className="inline-flex items-center gap-1">
                                                    <AlertTriangle className="size-3" />
                                                    未在画布找到 {mentionSummary.unmatchedAssets.length} 个 @素材
                                                </span>
                                            </Tag>
                                        ) : null}
                                    </div>

                                    {mentionSummary.matchedAssets.length > 0 ? (
                                        <div className="flex flex-wrap gap-1">
                                            {mentionSummary.matchedAssets.slice(0, 24).map((asset) => (
                                                <Tag key={asset.mentionKey} color="green" className="!m-0 !text-[11px]">
                                                    @{asset.displayName} ({asset.segmentCount}段)
                                                </Tag>
                                            ))}
                                            {mentionSummary.matchedAssets.length > 24 ? (
                                                <Tag className="!m-0 !text-[11px]">
                                                    +{mentionSummary.matchedAssets.length - 24} 个
                                                </Tag>
                                            ) : null}
                                        </div>
                                    ) : null}

                                    {/* Duplicate asset disambiguation */}
                                    {mentionSummary.duplicateAssets.length > 0 ? (
                                        <div className="mt-1 flex flex-col gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2">
                                            <div className="text-[11px] font-medium text-amber-500">
                                                画布中存在同名素材，请确认默认连线的节点：
                                            </div>
                                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                                {mentionSummary.duplicateAssets.map((asset) => (
                                                    <div key={asset.mentionKey} className="flex items-center gap-2">
                                                        <span className="shrink-0 text-xs font-medium">@{asset.displayName}</span>
                                                        <Select
                                                            size="small"
                                                            className="min-w-0 flex-1"
                                                            value={resolvedSelectedNodeIdByKey[asset.mentionKey]}
                                                            onChange={(nodeId) =>
                                                                setSelectedNodeIdByKey((prev) => ({
                                                                    ...prev,
                                                                    [asset.mentionKey]: nodeId,
                                                                }))
                                                            }
                                                            options={asset.candidates.map((candidate, idx) => ({
                                                                value: candidate.nodeId,
                                                                label: `${candidate.title} (#${idx + 1})`,
                                                            }))}
                                                        />
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ) : null}

                                    {/* Unmatched assets notice */}
                                    {mentionSummary.unmatchedAssets.length > 0 ? (
                                        <div className="mt-0.5 rounded-md border border-orange-500/25 bg-orange-500/5 px-2.5 py-2 text-[11px]">
                                            <div className="mb-1 opacity-80">
                                                以下 @素材 暂未在当前画布中找到（创建时会保留原 @文本，上传对应素材到画布后仍可在节点里一键匹配）：
                                            </div>
                                            <div className="flex flex-wrap gap-1">
                                                {visibleUnmatched.map((item) => (
                                                    <Tooltip
                                                        key={item.name}
                                                        title={`共 ${item.segmentCount} 段分镜引用，首次出现于第 ${item.firstSegmentIndex} 段`}
                                                    >
                                                        <Tag color="orange" className="!m-0 !text-[11px]">
                                                            @{item.name} ×{item.segmentCount}
                                                        </Tag>
                                                    </Tooltip>
                                                ))}
                                                {!showAllUnmatched && mentionSummary.unmatchedAssets.length > visibleUnmatched.length ? (
                                                    <Button
                                                        type="link"
                                                        size="small"
                                                        className="!h-5 !px-1 !text-[11px]"
                                                        onClick={() => setShowAllUnmatched(true)}
                                                    >
                                                        展开其余 {mentionSummary.unmatchedAssets.length - visibleUnmatched.length} 个
                                                    </Button>
                                                ) : null}
                                            </div>
                                        </div>
                                    ) : null}
                                </div>

                                {/* Preview list */}
                                <div className="flex flex-col gap-1.5">
                                    <div className="flex items-center justify-between text-xs opacity-70">
                                        <span>分镜预览（已选 {selectedSegments.length} 段）</span>
                                        {selectedSegments.length > INITIAL_PREVIEW_LIMIT ? (
                                            <Button
                                                type="link"
                                                size="small"
                                                className="!h-5 !px-1 !text-xs"
                                                onClick={() => setShowAllPreview((v) => !v)}
                                            >
                                                {showAllPreview
                                                    ? `收起到前 ${INITIAL_PREVIEW_LIMIT} 段`
                                                    : `展开全部 ${selectedSegments.length} 段`}
                                            </Button>
                                        ) : null}
                                    </div>
                                    <div className="thin-scrollbar max-h-[260px] space-y-1.5 overflow-y-auto rounded-lg border border-neutral-500/20 p-2">
                                        {visibleSegments.map((segment, idx) => {
                                            const segAnalysis = mentionSummary.perSegment[idx];
                                            const matchedCount = segAnalysis?.groups.length ?? 0;
                                            const unmatchedCount = segAnalysis?.unmatchedNames.length ?? 0;
                                            const displayTitle =
                                                titleMode === "sequence" ? segment.shortTitle : segment.heading;
                                            return (
                                                <div
                                                    key={`${segment.index}-${segment.heading}`}
                                                    className="rounded-md border border-neutral-500/15 bg-neutral-500/[0.04] px-2.5 py-1.5"
                                                >
                                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                                        <div className="flex min-w-0 items-center gap-1.5">
                                                            <span className="inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded bg-amber-500/15 px-1 text-[11px] font-medium text-amber-500">
                                                                #{segment.index}
                                                            </span>
                                                            <span className="truncate text-xs font-medium">{displayTitle}</span>
                                                        </div>
                                                        <div className="flex shrink-0 items-center gap-1">
                                                            {segment.ratio ? (
                                                                <Tag className="!m-0 !text-[10px]">{segment.ratio}</Tag>
                                                            ) : null}
                                                            {segment.seconds ? (
                                                                <Tag className="!m-0 !text-[10px]">{segment.seconds}s</Tag>
                                                            ) : null}
                                                            {matchedCount > 0 ? (
                                                                <Tag color="green" className="!m-0 !text-[10px]">
                                                                    自动连线 {matchedCount}
                                                                </Tag>
                                                            ) : null}
                                                            {unmatchedCount > 0 ? (
                                                                <Tag color="orange" className="!m-0 !text-[10px]">
                                                                    未匹配 {unmatchedCount}
                                                                </Tag>
                                                            ) : null}
                                                        </div>
                                                    </div>
                                                    <div className="mt-1 line-clamp-2 whitespace-pre-wrap text-[11px] opacity-65">
                                                        {segment.rawPrompt}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {!showAllPreview && selectedSegments.length > INITIAL_PREVIEW_LIMIT ? (
                                            <div className="py-1.5 text-center">
                                                <Button
                                                    type="link"
                                                    size="small"
                                                    onClick={() => setShowAllPreview(true)}
                                                >
                                                    还有 {selectedSegments.length - INITIAL_PREVIEW_LIMIT} 段分镜，点击展开全部
                                                </Button>
                                            </div>
                                        ) : null}
                                    </div>
                                </div>
                            </>
                        )}
                    </>
                )}

                {readError ? <Alert type="error" showIcon message={readError} /> : null}
            </div>
        </Modal>
    );
}
