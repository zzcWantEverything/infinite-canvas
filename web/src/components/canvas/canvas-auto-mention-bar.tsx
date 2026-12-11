import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { App, Button, Popover } from "antd";
import {
    AlertTriangle,
    Check,
    CheckCircle2,
    FileText,
    Image as ImageIcon,
    Link2,
    Music2,
    Sparkles,
    Video,
    X,
} from "lucide-react";

import {
    analyzePromptAutoMentions,
    type AutoMentionAnalysis,
    type AutoMentionCandidate,
    type AutoMentionGroup,
} from "@/lib/canvas/canvas-prompt-auto-mention";
import type { CanvasResourceKind } from "@/lib/canvas/canvas-resource-references";
import { cachedImageUrlFor, getImagePreviewRevision, previewUrlFor, subscribeImagePreviews } from "@/services/image-storage";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasNodeData } from "@/types/canvas";

type CanvasAutoMentionBarProps = {
    prompt: string;
    currentNodeId: string;
    nodes: CanvasNodeData[];
    connectedNodes: CanvasNodeData[];
    onConfirm: (analysis: AutoMentionAnalysis, selectedNodeIdByKey: Record<string, string>) => void;
    compact?: boolean;
};

const KIND_LABELS: Record<CanvasResourceKind, string> = {
    image: "图片",
    video: "视频",
    audio: "音频",
    text: "文本",
};

const KIND_BADGE_CLASSES: Record<CanvasResourceKind, string> = {
    image: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
    video: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
    audio: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    text: "bg-stone-500/15 text-stone-700 dark:text-stone-300 border-stone-500/30",
};

export function CanvasAutoMentionBar({
    prompt,
    currentNodeId,
    nodes,
    connectedNodes,
    onConfirm,
    compact = false,
}: CanvasAutoMentionBarProps) {
    const { message } = App.useApp();
    const isDark = useThemeStore((state) => state.theme) === "dark";
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);

    const analysis = useMemo(
        () => analyzePromptAutoMentions(prompt, currentNodeId, nodes, connectedNodes),
        [prompt, currentNodeId, nodes, connectedNodes],
    );

    const [dismissedSignature, setDismissedSignature] = useState("");
    const [selectedByKey, setSelectedByKey] = useState<Record<string, string>>({});

    // 切换节点时重置忽略与选择状态。
    useEffect(() => {
        setDismissedSignature("");
        setSelectedByKey({});
    }, [currentNodeId]);

    // 有效选择：只保留仍存在于当前候选中的 nodeId。
    const effectiveSelection = useMemo(() => {
        const result: Record<string, string> = {};
        for (const group of analysis.groups) {
            if (!group.isDuplicate && group.candidates.length === 1) {
                result[group.mentionKey] = group.candidates[0].nodeId;
                continue;
            }
            const picked = selectedByKey[group.mentionKey];
            if (picked && group.candidates.some((c) => c.nodeId === picked)) {
                result[group.mentionKey] = picked;
            }
        }
        return result;
    }, [analysis.groups, selectedByKey]);

    if (!analysis.hasActionable || analysis.signature === dismissedSignature) {
        return null;
    }

    const unresolvedDuplicateCount = analysis.duplicateGroups.filter(
        (group) => !effectiveSelection[group.mentionKey],
    ).length;
    const hasDuplicates = analysis.duplicateGroups.length > 0;
    const newConnectionCount = (() => {
        const pickedIds = new Set<string>();
        let count = 0;
        for (const group of analysis.groups) {
            const pickedId = effectiveSelection[group.mentionKey];
            if (!pickedId || pickedIds.has(pickedId)) continue;
            pickedIds.add(pickedId);
            const candidate = group.candidates.find((item) => item.nodeId === pickedId);
            if (candidate && !candidate.alreadyConnected) count += 1;
        }
        return count;
    })();

    const handleConfirm = () => {
        if (unresolvedDuplicateCount > 0) {
            message.warning(`还有 ${unresolvedDuplicateCount} 处重名素材未选择，请先点选具体素材`);
            return;
        }
        onConfirm(analysis, effectiveSelection);
        setSelectedByKey({});
        setDismissedSignature("");
    };

    return (
        <div
            data-canvas-no-zoom
            className={`mt-2 rounded-xl border-2 p-3 shadow-md transition-colors ${
                hasDuplicates
                    ? isDark
                        ? "border-amber-400/85 bg-amber-500/15"
                        : "border-amber-500/85 bg-amber-50/95"
                    : isDark
                      ? "border-blue-400/80 bg-blue-500/15"
                      : "border-blue-500/75 bg-blue-50/95"
            }`}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            {/* 醒目标题栏 */}
            <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                    <span
                        className={`grid size-6 shrink-0 place-items-center rounded-lg ${
                            hasDuplicates
                                ? "bg-amber-500 text-white shadow-sm"
                                : "bg-blue-600 text-white shadow-sm"
                        }`}
                    >
                        {hasDuplicates ? (
                            <AlertTriangle className="size-3.5" />
                        ) : (
                            <Sparkles className="size-3.5" />
                        )}
                    </span>
                    <div className="min-w-0">
                        <div
                            className={`text-xs font-bold leading-snug ${
                                hasDuplicates
                                    ? isDark
                                        ? "text-amber-200"
                                        : "text-amber-900"
                                    : isDark
                                      ? "text-blue-200"
                                      : "text-blue-900"
                            }`}
                        >
                            {hasDuplicates
                                ? `检测到 ${analysis.groups.length} 个画布素材，其中 ${analysis.duplicateGroups.length} 处重名需确认`
                                : `检测到 ${analysis.groups.length} 个画布素材，可一键自动 @ 并连线`}
                        </div>
                        <div
                            className={`text-[11px] leading-snug ${
                                isDark ? "text-white/70" : "text-slate-600"
                            }`}
                        >
                            {hasDuplicates
                                ? "请先在下方重名提示中点选对应素材，确认后将自动连线并在原文字旁附加引用"
                                : newConnectionCount > 0
                                  ? `确认后将自动连线 ${newConnectionCount} 个新素材，并在原文字旁附加图片/视频引用`
                                  : "所需素材均已连线，确认后将在原文字旁附加对应引用"}
                        </div>
                    </div>
                </div>
                <button
                    type="button"
                    className={`grid size-6 shrink-0 place-items-center rounded-md transition ${
                        isDark ? "text-white/60 hover:bg-white/10 hover:text-white" : "text-slate-500 hover:bg-black/5 hover:text-slate-800"
                    }`}
                    title="暂不处理"
                    aria-label="暂不处理"
                    onClick={() => setDismissedSignature(analysis.signature)}
                >
                    <X className="size-3.5" />
                </button>
            </div>

            {/* 详情列表（可滚动防止撑爆弹窗） */}
            <div className={`thin-scrollbar mt-2.5 space-y-2 overflow-y-auto pr-0.5 ${compact ? "max-h-44" : "max-h-60"}`}>
                {/* 重名冲突优先置顶、高亮提示 */}
                {analysis.duplicateGroups.map((group) => (
                    <DuplicateConflictBlock
                        key={group.mentionKey}
                        group={group}
                        selectedNodeId={effectiveSelection[group.mentionKey]}
                        isDark={isDark}
                        onSelect={(nodeId) =>
                            setSelectedByKey((prev) => ({
                                ...prev,
                                [group.mentionKey]: nodeId,
                            }))
                        }
                    />
                ))}

                {/* 唯一命中的素材列表 */}
                {analysis.uniqueGroups.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                        {analysis.uniqueGroups.map((group) => {
                            const candidate = group.candidates[0];
                            return (
                                <UniqueMatchPill
                                    key={group.mentionKey}
                                    group={group}
                                    candidate={candidate}
                                    isDark={isDark}
                                />
                            );
                        })}
                    </div>
                ) : null}

                {/* 提示词里同批未在当前画布找到的 @名称 */}
                {analysis.unmatchedNames.length > 0 ? (
                    <div
                        className={`flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                            isDark
                                ? "border-rose-400/35 bg-rose-500/10 text-rose-200"
                                : "border-rose-300 bg-rose-50 text-rose-800"
                        }`}
                    >
                        <span className="font-semibold">当前画布未找到：</span>
                        {analysis.unmatchedNames.map((name) => (
                            <span
                                key={name}
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                    isDark ? "bg-rose-500/20 text-rose-100" : "bg-rose-100 text-rose-900"
                                }`}
                            >
                                @{name}
                            </span>
                        ))}
                        <span className="opacity-75">（请确认已上传到当前画布且名称一致）</span>
                    </div>
                ) : null}
            </div>

            {/* 底部醒目确认操作区 */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-2.5 dark:border-white/10">
                <div className="text-[11px] font-medium">
                    {unresolvedDuplicateCount > 0 ? (
                        <span className={isDark ? "text-amber-300" : "text-amber-700"}>
                            ⚠ 请先解决 {unresolvedDuplicateCount} 处重名冲突再确认
                        </span>
                    ) : (
                        <span className={isDark ? "text-emerald-300" : "text-emerald-700"}>
                            ✓ 全部 {analysis.groups.length} 个 @引用已就绪
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        size="small"
                        onClick={() => setDismissedSignature(analysis.signature)}
                    >
                        暂不处理
                    </Button>
                    <Button
                        type="primary"
                        size="middle"
                        disabled={unresolvedDuplicateCount > 0}
                        className={`!h-8 !rounded-lg !px-3.5 !text-xs !font-semibold shadow-sm ${
                            unresolvedDuplicateCount > 0
                                ? ""
                                : "!bg-blue-600 hover:!bg-blue-500"
                        }`}
                        icon={
                            unresolvedDuplicateCount > 0 ? (
                                <AlertTriangle className="size-3.5" />
                            ) : (
                                <CheckCircle2 className="size-3.5" />
                            )
                        }
                        onClick={handleConfirm}
                    >
                        {unresolvedDuplicateCount > 0
                            ? `请先选择 ${unresolvedDuplicateCount} 处重名`
                            : `确认自动引用并连线（${analysis.groups.length} 个）`}
                    </Button>
                </div>
            </div>
        </div>
    );
}

function DuplicateConflictBlock({
    group,
    selectedNodeId,
    isDark,
    onSelect,
}: {
    group: AutoMentionGroup;
    selectedNodeId?: string;
    isDark: boolean;
    onSelect: (nodeId: string) => void;
}) {
    const resolved = Boolean(selectedNodeId);
    return (
        <div
            className={`rounded-lg border-2 p-2.5 transition-colors ${
                resolved
                    ? isDark
                        ? "border-emerald-400/50 bg-emerald-500/10"
                        : "border-emerald-400/70 bg-emerald-50/70"
                    : isDark
                      ? "border-amber-400/80 bg-amber-500/15"
                      : "border-amber-400 bg-amber-100/70"
            }`}
        >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold">
                    <AlertTriangle
                        className={`size-3.5 shrink-0 ${
                            resolved
                                ? isDark
                                    ? "text-emerald-300"
                                    : "text-emerald-600"
                                : isDark
                                  ? "text-amber-300"
                                  : "text-amber-700"
                        }`}
                    />
                    <span className={isDark ? "text-white" : "text-slate-900"}>
                        重名提示：@{group.displayName}
                    </span>
                    <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            resolved
                                ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-200"
                                : "bg-amber-500/25 text-amber-900 dark:text-amber-200"
                        }`}
                    >
                        {resolved ? "已选定" : `画布有 ${group.candidates.length} 个同名素材 · 请点选`}
                    </span>
                </div>
                {group.occurrences > 1 ? (
                    <span className="text-[10px] opacity-70">出现 {group.occurrences} 次</span>
                ) : null}
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {group.candidates.map((candidate, index) => {
                    const selected = candidate.nodeId === selectedNodeId;
                    return (
                        <Popover
                            key={candidate.nodeId}
                            placement="topLeft"
                            mouseEnterDelay={0.12}
                            content={<CandidateHoverPreview candidate={candidate} />}
                        >
                            <button
                                type="button"
                                className={`flex w-full min-w-0 items-center gap-2 rounded-lg border-2 px-2 py-1.5 text-left transition ${
                                    selected
                                        ? isDark
                                            ? "border-blue-400 bg-blue-500/25 ring-2 ring-blue-400/35"
                                            : "border-blue-600 bg-blue-50 ring-2 ring-blue-500/25"
                                        : isDark
                                          ? "border-white/15 bg-black/25 hover:border-amber-400/80 hover:bg-white/10"
                                          : "border-black/10 bg-white hover:border-amber-500 hover:bg-amber-50/40"
                                }`}
                                onClick={() => onSelect(candidate.nodeId)}
                            >
                                <CandidateThumb candidate={candidate} size="md" />
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1">
                                        <span
                                            className={`truncate text-xs font-semibold ${
                                                isDark ? "text-white" : "text-slate-900"
                                            }`}
                                        >
                                            {candidate.title}
                                        </span>
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
                                        <span
                                            className={`rounded border px-1 py-0 font-medium ${KIND_BADGE_CLASSES[candidate.kind]}`}
                                        >
                                            {KIND_LABELS[candidate.kind]} #{index + 1}
                                        </span>
                                        {candidate.naturalWidth && candidate.naturalHeight ? (
                                            <span className="opacity-65">
                                                {candidate.naturalWidth}×{candidate.naturalHeight}
                                            </span>
                                        ) : null}
                                        {candidate.alreadyConnected ? (
                                            <span className="rounded bg-emerald-500/20 px-1 text-emerald-700 dark:text-emerald-300">
                                                已连线
                                            </span>
                                        ) : null}
                                    </div>
                                </div>
                                <span
                                    className={`grid size-5 shrink-0 place-items-center rounded-full border ${
                                        selected
                                            ? "border-blue-500 bg-blue-600 text-white"
                                            : isDark
                                              ? "border-white/30"
                                              : "border-slate-300"
                                    }`}
                                >
                                    {selected ? <Check className="size-3" /> : null}
                                </span>
                            </button>
                        </Popover>
                    );
                })}
            </div>
        </div>
    );
}

function UniqueMatchPill({
    group,
    candidate,
    isDark,
}: {
    group: AutoMentionGroup;
    candidate: AutoMentionCandidate;
    isDark: boolean;
}) {
    return (
        <Popover
            placement="topLeft"
            mouseEnterDelay={0.12}
            content={<CandidateHoverPreview candidate={candidate} />}
        >
            <span
                className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${
                    isDark
                        ? "border-blue-400/40 bg-black/25 text-white"
                        : "border-blue-200 bg-white text-slate-800 shadow-xs"
                }`}
            >
                <CandidateThumb candidate={candidate} size="sm" />
                <span className="font-semibold text-blue-600 dark:text-blue-300">
                    @{group.displayName}
                </span>
                <span
                    className={`rounded border px-1 py-0 text-[10px] font-medium ${KIND_BADGE_CLASSES[candidate.kind]}`}
                >
                    {KIND_LABELS[candidate.kind]}
                </span>
                <span
                    className={`inline-flex items-center gap-0.5 text-[10px] font-medium ${
                        candidate.alreadyConnected
                            ? "text-emerald-600 dark:text-emerald-300"
                            : "text-blue-600 dark:text-blue-300"
                    }`}
                >
                    <Link2 className="size-2.5" />
                    {candidate.alreadyConnected ? "已连线" : "待连线"}
                </span>
            </span>
        </Popover>
    );
}

function CandidateThumb({
    candidate,
    size,
}: {
    candidate: AutoMentionCandidate;
    size: "sm" | "md";
}) {
    const dim = size === "md" ? "size-9 rounded-md" : "size-5 rounded";
    const thumbnail =
        previewUrlFor(candidate.storageKey) ||
        cachedImageUrlFor(candidate.storageKey) ||
        candidate.previewUrl;

    if (candidate.kind === "image" && thumbnail) {
        return (
            <img
                src={thumbnail}
                alt={candidate.title}
                loading="lazy"
                decoding="async"
                className={`${dim} shrink-0 object-cover`}
            />
        );
    }
    if (candidate.kind === "video" && candidate.previewUrl?.startsWith("blob:")) {
        return (
            <video
                src={candidate.previewUrl}
                muted
                preload="metadata"
                className={`${dim} shrink-0 bg-black object-cover`}
            />
        );
    }
    const Icon =
        candidate.kind === "image"
            ? ImageIcon
            : candidate.kind === "video"
              ? Video
              : candidate.kind === "audio"
                ? Music2
                : FileText;
    return (
        <span className={`${dim} grid shrink-0 place-items-center bg-black/10 dark:bg-white/10`}>
            <Icon className={size === "md" ? "size-4 opacity-80" : "size-3 opacity-80"} />
        </span>
    );
}

function CandidateHoverPreview({ candidate }: { candidate: AutoMentionCandidate }) {
    const src =
        previewUrlFor(candidate.storageKey) ||
        cachedImageUrlFor(candidate.storageKey) ||
        candidate.previewUrl;
    return (
        <div className="max-w-64 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                <span className="truncate">{candidate.title}</span>
                <span className="shrink-0 opacity-65">{KIND_LABELS[candidate.kind]}</span>
            </div>
            {candidate.kind === "image" && src ? (
                <img
                    src={src}
                    alt={candidate.title}
                    className="block max-h-56 max-w-60 rounded-lg object-contain"
                />
            ) : candidate.kind === "video" && candidate.previewUrl ? (
                <video
                    src={candidate.previewUrl}
                    controls
                    muted
                    preload={candidate.previewUrl.startsWith("blob:") ? "metadata" : "none"}
                    className="block max-h-52 max-w-60 rounded-lg bg-black object-contain"
                />
            ) : candidate.kind === "audio" && candidate.previewUrl ? (
                <audio
                    src={candidate.previewUrl}
                    controls
                    preload={candidate.previewUrl.startsWith("blob:") ? "metadata" : "none"}
                    className="w-56"
                />
            ) : candidate.text ? (
                <div className="max-h-36 overflow-auto whitespace-pre-wrap text-xs opacity-85">
                    {candidate.text}
                </div>
            ) : null}
        </div>
    );
}
