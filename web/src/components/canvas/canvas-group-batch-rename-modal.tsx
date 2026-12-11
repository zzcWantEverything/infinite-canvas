import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button, Checkbox, Input, InputNumber, Modal, Segmented } from "antd";
import { ArrowRight, FileText, Image as ImageIcon, ListOrdered, Music2, Puzzle, RotateCcw, Video } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import {
    buildBatchRenamePlan,
    DEFAULT_GROUP_BATCH_RENAME_RULE,
    sortGroupMemberNodes,
    type GroupBatchRenameRule,
    type GroupBatchRenameSortMode,
} from "@/lib/canvas/canvas-group-batch-rename";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { cachedImageUrlFor, getImagePreviewRevision, previewUrlFor, subscribeImagePreviews } from "@/services/image-storage";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export type GroupBatchRenamePayload = {
    groupId: string;
    titlesByNodeId: Record<string, string>;
};

type Props = {
    open: boolean;
    group: CanvasNodeData | null;
    nodes: CanvasNodeData[];
    onClose: () => void;
    onConfirm: (payload: GroupBatchRenamePayload) => void;
};

type KindFilter = "all" | "video" | "image" | "text" | "audio";

const PREFIX_PRESETS = ["分镜", "镜头", "剧情", "角色", "场景", "图"] as const;

export function CanvasGroupBatchRenameModal({ open, group, nodes, onClose, onConfirm }: Props) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const isDark = colorTheme === "dark";
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);

    const [prefix, setPrefix] = useState(DEFAULT_GROUP_BATCH_RENAME_RULE.prefix);
    const [suffix, setSuffix] = useState(DEFAULT_GROUP_BATCH_RENAME_RULE.suffix);
    const [startNumber, setStartNumber] = useState(DEFAULT_GROUP_BATCH_RENAME_RULE.startNumber);
    const [zeroPad, setZeroPad] = useState<0 | 2 | 3>(DEFAULT_GROUP_BATCH_RENAME_RULE.zeroPad);
    const [sortMode, setSortMode] = useState<GroupBatchRenameSortMode>("row_major");
    const [kindFilter, setKindFilter] = useState<KindFilter>("all");
    const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
    const [manualOverrides, setManualOverrides] = useState<Record<string, string>>({});

    const allMembers = useMemo(() => {
        if (!group) return [];
        return nodes.filter((node) => node.metadata?.groupId === group.id && node.type !== CanvasNodeType.Group);
    }, [group, nodes]);

    const kindCounts = useMemo(() => {
        const counts = { video: 0, image: 0, text: 0, audio: 0 };
        for (const node of allMembers) {
            if (node.type === CanvasNodeType.Video) counts.video += 1;
            else if (node.type === CanvasNodeType.Image) counts.image += 1;
            else if (node.type === CanvasNodeType.Text) counts.text += 1;
            else if (node.type === CanvasNodeType.Audio) counts.audio += 1;
        }
        return counts;
    }, [allMembers]);

    const distinctKindCount = useMemo(
        () => [kindCounts.video, kindCounts.image, kindCounts.text, kindCounts.audio].filter((c) => c > 0).length,
        [kindCounts],
    );

    const visibleMembers = useMemo(() => {
        const filtered =
            kindFilter === "all"
                ? allMembers
                : allMembers.filter((node) => node.type === kindFilter);
        return sortGroupMemberNodes(filtered, sortMode);
    }, [allMembers, kindFilter, sortMode]);

    // 每次打开弹窗重置为「分镜1, 分镜2, 分镜3...」默认配置，方便直接一键应用。
    useEffect(() => {
        if (!open || !group) return;
        setPrefix(DEFAULT_GROUP_BATCH_RENAME_RULE.prefix);
        setSuffix(DEFAULT_GROUP_BATCH_RENAME_RULE.suffix);
        setStartNumber(DEFAULT_GROUP_BATCH_RENAME_RULE.startNumber);
        setZeroPad(DEFAULT_GROUP_BATCH_RENAME_RULE.zeroPad);
        setSortMode("row_major");
        setKindFilter("all");
        setExcludedIds(new Set());
        setManualOverrides({});
    }, [group?.id, open]);

    const selectedIdSet = useMemo(() => {
        const next = new Set<string>();
        for (const node of visibleMembers) {
            if (!excludedIds.has(node.id)) next.add(node.id);
        }
        return next;
    }, [excludedIds, visibleMembers]);

    const rule: GroupBatchRenameRule = useMemo(
        () => ({ prefix, suffix, startNumber, zeroPad }),
        [prefix, suffix, startNumber, zeroPad],
    );

    const renamePlan = useMemo(
        () => buildBatchRenamePlan(visibleMembers, selectedIdSet, rule, manualOverrides),
        [manualOverrides, rule, selectedIdSet, visibleMembers],
    );

    const effectiveChanges = useMemo(() => {
        const result: Record<string, string> = {};
        for (const node of visibleMembers) {
            if (!selectedIdSet.has(node.id)) continue;
            const nextTitle = (renamePlan[node.id] ?? "").trim();
            if (!nextTitle) continue;
            result[node.id] = nextTitle;
        }
        return result;
    }, [renamePlan, selectedIdSet, visibleMembers]);

    const changedCount = useMemo(() => {
        let count = 0;
        for (const node of visibleMembers) {
            const nextTitle = effectiveChanges[node.id];
            if (nextTitle && nextTitle !== node.title) count += 1;
        }
        return count;
    }, [effectiveChanges, visibleMembers]);

    const allVisibleSelected = visibleMembers.length > 0 && selectedIdSet.size === visibleMembers.length;
    const someVisibleSelected = selectedIdSet.size > 0 && selectedIdSet.size < visibleMembers.length;
    const manualCount = Object.keys(manualOverrides).length;

    const toggleAllVisible = (checked: boolean) => {
        setExcludedIds((prev) => {
            const next = new Set(prev);
            for (const node of visibleMembers) {
                if (checked) next.delete(node.id);
                else next.add(node.id);
            }
            return next;
        });
    };

    const toggleOne = (nodeId: string, checked: boolean) => {
        setExcludedIds((prev) => {
            const next = new Set(prev);
            if (checked) next.delete(nodeId);
            else next.add(nodeId);
            return next;
        });
    };

    const handleSubmit = () => {
        if (!group) return;
        const count = Object.keys(effectiveChanges).length;
        if (!count) return;
        onConfirm({ groupId: group.id, titlesByNodeId: effectiveChanges });
    };

    const surfaceBg = isDark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.03)";
    const kindFilterOptions = useMemo(() => {
        const opts: { label: string; value: KindFilter }[] = [
            { label: `全部 (${allMembers.length})`, value: "all" },
        ];
        if (kindCounts.video > 0) opts.push({ label: `视频 (${kindCounts.video})`, value: "video" });
        if (kindCounts.image > 0) opts.push({ label: `图片 (${kindCounts.image})`, value: "image" });
        if (kindCounts.text > 0) opts.push({ label: `文本 (${kindCounts.text})`, value: "text" });
        if (kindCounts.audio > 0) opts.push({ label: `音频 (${kindCounts.audio})`, value: "audio" });
        return opts;
    }, [allMembers.length, kindCounts]);

    return (
        <Modal
            open={open && Boolean(group)}
            onCancel={onClose}
            centered
            width={680}
            destroyOnHidden
            title={
                <div className="flex items-center gap-2 pr-8">
                    <ListOrdered className="size-4 shrink-0 text-blue-500" />
                    <span className="truncate">
                        批量编辑组内节点名称{group?.title ? ` · ${group.title}` : ""}
                    </span>
                </div>
            }
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs opacity-70">
                        已选 <strong className="tabular-nums">{selectedIdSet.size}</strong> / {visibleMembers.length} 个节点
                        {changedCount > 0 ? (
                            <>
                                ，将更新 <strong className="tabular-nums text-blue-500">{changedCount}</strong> 个名称
                            </>
                        ) : (
                            "（名称均未变化）"
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={Object.keys(effectiveChanges).length === 0}
                            onClick={handleSubmit}
                        >
                            应用新名称（{Object.keys(effectiveChanges).length}）
                        </Button>
                    </div>
                </div>
            }
        >
            <div
                data-canvas-shortcuts-ignore
                data-canvas-no-zoom
                className="space-y-3 pt-1"
                onWheelCapture={(event) => event.stopPropagation()}
            >
                {/* 命名规则配置区 */}
                <div
                    className="space-y-2.5 rounded-xl border p-3"
                    style={{ background: surfaceBg, borderColor: theme.toolbar.border }}
                >
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium opacity-70">常用前缀：</span>
                        {PREFIX_PRESETS.map((preset) => {
                            const active = prefix === preset;
                            return (
                                <button
                                    key={preset}
                                    type="button"
                                    className={`rounded-full border px-2.5 py-0.5 text-xs transition ${
                                        active
                                            ? "border-blue-500 bg-blue-500 text-white"
                                            : isDark
                                              ? "border-white/15 bg-white/5 hover:bg-white/10"
                                              : "border-black/10 bg-white hover:bg-black/5"
                                    }`}
                                    onClick={() => {
                                        setPrefix(preset);
                                        setManualOverrides({});
                                    }}
                                >
                                    {preset}
                                </button>
                            );
                        })}
                        <button
                            type="button"
                            className={`rounded-full border px-2.5 py-0.5 text-xs transition ${
                                prefix === ""
                                    ? "border-blue-500 bg-blue-500 text-white"
                                    : isDark
                                      ? "border-white/15 bg-white/5 hover:bg-white/10"
                                      : "border-black/10 bg-white hover:bg-black/5"
                            }`}
                            onClick={() => {
                                setPrefix("");
                                setManualOverrides({});
                            }}
                        >
                            纯数字
                        </button>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                        <div className="sm:col-span-4">
                            <div className="mb-1 text-[11px] opacity-65">前缀</div>
                            <Input
                                value={prefix}
                                placeholder="例如：分镜"
                                allowClear
                                onChange={(e) => setPrefix(e.target.value)}
                                onPressEnter={handleSubmit}
                            />
                        </div>
                        <div className="sm:col-span-2">
                            <div className="mb-1 text-[11px] opacity-65">起始号</div>
                            <InputNumber
                                className="!w-full"
                                min={0}
                                max={99999}
                                value={startNumber}
                                onChange={(val) => setStartNumber(typeof val === "number" ? val : 1)}
                            />
                        </div>
                        <div className="sm:col-span-3">
                            <div className="mb-1 text-[11px] opacity-65">数字位数</div>
                            <Segmented
                                block
                                size="middle"
                                value={zeroPad}
                                onChange={(val) => setZeroPad(val as 0 | 2 | 3)}
                                options={[
                                    { label: "1,2,3", value: 0 },
                                    { label: "01,02", value: 2 },
                                    { label: "001", value: 3 },
                                ]}
                            />
                        </div>
                        <div className="sm:col-span-3">
                            <div className="mb-1 text-[11px] opacity-65">后缀（可选）</div>
                            <Input
                                value={suffix}
                                placeholder="例如：镜"
                                allowClear
                                onChange={(e) => setSuffix(e.target.value)}
                                onPressEnter={handleSubmit}
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] opacity-65">编号顺序：</span>
                            <Segmented
                                size="small"
                                value={sortMode}
                                onChange={(val) => setSortMode(val as GroupBatchRenameSortMode)}
                                options={[
                                    { label: "从左到右·从上到下", value: "row_major" },
                                    { label: "从上到下·从左到右", value: "col_major" },
                                    { label: "画布默认顺序", value: "canvas_order" },
                                ]}
                            />
                        </div>
                        {manualCount > 0 ? (
                            <Button
                                size="small"
                                type="link"
                                icon={<RotateCcw className="size-3" />}
                                className="!px-1 !text-xs"
                                onClick={() => setManualOverrides({})}
                            >
                                清除 {manualCount} 处手动修改
                            </Button>
                        ) : null}
                    </div>

                    {distinctKindCount > 1 ? (
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] opacity-65">筛选类型：</span>
                            <Segmented
                                size="small"
                                value={kindFilter}
                                onChange={(val) => setKindFilter(val as KindFilter)}
                                options={kindFilterOptions}
                            />
                        </div>
                    ) : null}
                </div>

                {/* 预览与逐条微调列表 */}
                <div className="overflow-hidden rounded-xl border" style={{ borderColor: theme.toolbar.border }}>
                    <div
                        className="flex items-center justify-between gap-2 border-b px-3 py-2 text-xs"
                        style={{ background: surfaceBg, borderColor: theme.toolbar.border }}
                    >
                        <Checkbox
                            checked={allVisibleSelected}
                            indeterminate={someVisibleSelected}
                            onChange={(e) => toggleAllVisible(e.target.checked)}
                        >
                            <span className="font-medium">全选组内节点（{visibleMembers.length}）</span>
                        </Checkbox>
                        <span className="text-[11px] opacity-60">右侧可直接逐条微调名称</span>
                    </div>

                    {visibleMembers.length === 0 ? (
                        <div className="py-10 text-center text-xs opacity-60">该分组内暂无可重命名的节点</div>
                    ) : (
                        <div className="thin-scrollbar max-h-[42vh] divide-y overflow-y-auto" style={{ borderColor: theme.toolbar.border }}>
                            {visibleMembers.map((node, idx) => {
                                const checked = selectedIdSet.has(node.id);
                                const nextTitle = renamePlan[node.id] ?? node.title;
                                const isManual = manualOverrides[node.id] !== undefined;
                                return (
                                    <div
                                        key={node.id}
                                        className={`flex items-center gap-2.5 px-3 py-2 transition-opacity ${checked ? "" : "opacity-45"}`}
                                        style={{ borderColor: theme.toolbar.border }}
                                    >
                                        <Checkbox
                                            checked={checked}
                                            onChange={(e) => toggleOne(node.id, e.target.checked)}
                                        />
                                        <span className="w-6 shrink-0 text-right font-mono text-[11px] opacity-45">
                                            {idx + 1}
                                        </span>
                                        <MemberThumb node={node} />
                                        <div className="min-w-0 flex-1">
                                            <div className="truncate text-xs opacity-75" title={node.title || "未命名节点"}>
                                                {node.title || "未命名节点"}
                                            </div>
                                        </div>
                                        <ArrowRight className="size-3.5 shrink-0 opacity-40" />
                                        <div className="w-44 shrink-0 sm:w-52">
                                            <Input
                                                size="small"
                                                disabled={!checked}
                                                value={checked ? nextTitle : node.title}
                                                status={checked && !nextTitle.trim() ? "error" : undefined}
                                                placeholder="输入节点名称"
                                                className={isManual ? "!border-blue-500/70" : undefined}
                                                onChange={(e) =>
                                                    setManualOverrides((prev) => ({
                                                        ...prev,
                                                        [node.id]: e.target.value,
                                                    }))
                                                }
                                                onPressEnter={handleSubmit}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </Modal>
    );
}

function MemberThumb({ node }: { node: CanvasNodeData }) {
    const resource = getNodeDefinition(node.type)?.resource?.(node);
    const content = node.metadata?.content || resource?.url;
    const thumbnail = previewUrlFor(node.metadata?.storageKey) || cachedImageUrlFor(node.metadata?.storageKey) || content;

    if ((node.type === CanvasNodeType.Image || resource?.kind === "image") && thumbnail) {
        return (
            <img
                src={thumbnail}
                alt={node.title}
                loading="lazy"
                decoding="async"
                className="size-7 shrink-0 rounded-md object-cover"
            />
        );
    }

    const Icon =
        node.type === CanvasNodeType.Video || resource?.kind === "video"
            ? Video
            : node.type === CanvasNodeType.Image || resource?.kind === "image"
              ? ImageIcon
              : node.type === CanvasNodeType.Audio || resource?.kind === "audio"
                ? Music2
                : node.type === CanvasNodeType.Text || resource?.kind === "text"
                  ? FileText
                  : Puzzle;

    return (
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-black/10 dark:bg-white/10">
            <Icon className="size-3.5 opacity-70" />
        </span>
    );
}
