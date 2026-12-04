import { useEffect, useState } from "react";
import { Button, Input, Modal, Select, Tag } from "antd";
import { Check, Grid2X2, Images, Sparkles } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { normalizeVideoSettingsForModel, videoModelResolutionOptions } from "@/components/copy/copy-settings-panel";
import { DRAMA_GRID_LAYOUTS } from "@/config/drama-styles";
import { cn } from "@/lib/utils";
import {
    createDefaultDramaSettings,
    normalizeDramaShotUnitTarget,
    patchDramaShotUnitTarget,
} from "@/services/api/drama";
import type { AiConfig } from "@/stores/use-config-store";
import type { DramaCreationMode, DramaGenSettings, DramaGridLayout } from "@/types/drama";

type DramaProjectModalProps = {
    open: boolean;
    mode: "create" | "edit";
    config: AiConfig;
    initial?: {
        title: string;
        description: string;
        creationMode: DramaCreationMode;
        settings: DramaGenSettings;
    };
    loading?: boolean;
    onCancel: () => void;
    onSubmit: (values: {
        title: string;
        description: string;
        creationMode: DramaCreationMode;
        settings: DramaGenSettings;
    }) => void;
};

const SCALE_OPTIONS = [
    { value: "1k", label: "1K · 标准分辨率（推荐）" },
    { value: "2k", label: "2K · 高清分辨率" },
    { value: "4k", label: "4K · 超高清分辨率" },
];

const RATIO_OPTIONS = [
    { value: "9:16", label: "竖屏 9:16（适合竖屏短剧）" },
    { value: "16:9", label: "横屏 16:9（推荐横屏成片）" },
    { value: "4:3", label: "横屏 4:3（经典画幅）" },
    { value: "3:4", label: "竖屏 3:4（竖版画幅）" },
    { value: "1:1", label: "方形 1:1（方形画幅）" },
];

export function DramaProjectModal({ open, mode, config, initial, loading = false, onCancel, onSubmit }: DramaProjectModalProps) {
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [creationMode, setCreationMode] = useState<DramaCreationMode>("multi_ref");
    const [settings, setSettings] = useState<DramaGenSettings>(() => createDefaultDramaSettings(config));

    useEffect(() => {
        if (!open) return;
        const defaults = createDefaultDramaSettings(config);
        const merged = { ...defaults, ...(initial?.settings || {}) };
        setTitle(initial?.title ?? "");
        setDescription(initial?.description ?? "");
        setCreationMode(initial?.creationMode ?? "multi_ref");
        setSettings({
            ...merged,
            shotUnitTarget: normalizeDramaShotUnitTarget(merged.shotUnitTarget),
        });
    }, [open, initial, config]);

    const patchSettings = (patch: Partial<DramaGenSettings>) => {
        setSettings((prev) => ({
            ...prev,
            ...(patch.videoModel !== undefined ? normalizeVideoSettingsForModel(prev, patch.videoModel) : {}),
            ...patch,
        }));
    };

    const shotUnitTarget = normalizeDramaShotUnitTarget(settings.shotUnitTarget);
    const resolutionOptions = videoModelResolutionOptions(settings.videoModel);

    const handleConfirm = () => {
        if (!title.trim()) return;
        onSubmit({
            title: title.trim(),
            description: description.trim(),
            creationMode,
            settings,
        });
    };

    return (
        <Modal
            open={open}
            title={mode === "create" ? "创建新项目" : "编辑项目"}
            width={680}
            onCancel={onCancel}
            destroyOnHidden
            footer={[
                <Button key="cancel" onClick={onCancel} disabled={loading}>
                    取消
                </Button>,
                <Button key="submit" type="primary" loading={loading} disabled={!title.trim()} onClick={handleConfirm}>
                    {mode === "create" ? "确认创建" : "保存修改"}
                </Button>,
            ]}
        >
            <div className="space-y-4 pt-2">
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                        <span>
                            项目名称 <span className="text-rose-500">*</span>
                        </span>
                        <Input
                            value={title}
                            maxLength={60}
                            placeholder="请输入项目名称"
                            onChange={(e) => setTitle(e.target.value)}
                            onPressEnter={handleConfirm}
                        />
                    </label>
                    <label className="space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                        <span>项目描述（可选）</span>
                        <Input
                            value={description}
                            maxLength={300}
                            placeholder="请输入项目描述"
                            onChange={(e) => setDescription(e.target.value)}
                        />
                    </label>
                </div>

                <div className="space-y-2">
                    <div className="text-xs font-medium text-stone-700 dark:text-stone-300">创作模式</div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <button
                            type="button"
                            onClick={() => setCreationMode("multi_grid")}
                            className={cn(
                                "flex cursor-pointer flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition-all",
                                creationMode === "multi_grid"
                                    ? "border-amber-500/80 bg-amber-500/10 ring-1 ring-amber-500/30"
                                    : "border-stone-200/80 bg-stone-50/50 hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900/40 dark:hover:border-stone-700",
                            )}
                        >
                            <div className="flex w-full items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-sm font-semibold text-stone-900 dark:text-stone-100">
                                    <Grid2X2 className="size-4 text-amber-500" />
                                    多宫格+多图参考
                                </span>
                            </div>
                            <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                                先批量生成多宫格分镜图，再转为视频（适合精细控制镜头构图与分镜布局）
                            </p>
                        </button>

                        <button
                            type="button"
                            onClick={() => setCreationMode("multi_ref")}
                            className={cn(
                                "flex cursor-pointer flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition-all",
                                creationMode === "multi_ref"
                                    ? "border-emerald-500/80 bg-emerald-500/10 ring-1 ring-emerald-500/30"
                                    : "border-stone-200/80 bg-stone-50/50 hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900/40 dark:hover:border-stone-700",
                            )}
                        >
                            <div className="flex w-full items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-sm font-semibold text-stone-900 dark:text-stone-100">
                                    <Images className="size-4 text-emerald-500" />
                                    多图参考图生视频
                                </span>
                                <Tag color="green" className="m-0 text-[10px]">
                                    <Sparkles className="mr-0.5 inline size-2.5" />
                                    推荐
                                </Tag>
                            </div>
                            <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                                新手推荐，直接参考角色、场景与物品图生成包含多角色的高质量视频画面
                            </p>
                        </button>
                    </div>
                    <div className="rounded-lg border border-stone-200/70 bg-stone-50/70 px-3 py-2 text-[11px] text-stone-500 dark:border-stone-800 dark:bg-stone-900/40 dark:text-stone-400">
                        {creationMode === "multi_grid"
                            ? "工作流：1. 剧本识别角色/场景 → 2. 生成角色场景参考图 → 3. 批量生成多宫格分镜图 → 4. 转为视频"
                            : "工作流：1. 剧本识别角色/场景 → 2. 生成角色场景参考图 → 3. 多图参考直接生成短剧视频"}
                    </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-stone-700 dark:text-stone-300">图片模型</div>
                        <ModelPicker
                            config={config}
                            capability="image"
                            fullWidth
                            value={settings.imageModel}
                            onChange={(imageModel) => patchSettings({ imageModel })}
                        />
                    </div>

                    {creationMode === "multi_grid" ? (
                        <div className="space-y-1.5">
                            <div className="text-xs font-medium text-stone-700 dark:text-stone-300">分镜布局</div>
                            <Select
                                className="w-full"
                                value={settings.gridLayout}
                                onChange={(gridLayout: DramaGridLayout) => patchSettings({ gridLayout })}
                                options={DRAMA_GRID_LAYOUTS.map((layout) => ({
                                    value: layout.id,
                                    label: (
                                        <div className="flex flex-col py-0.5">
                                            <span className="text-xs font-medium">{layout.name}</span>
                                            <span className="text-[10px] opacity-60">{layout.description}</span>
                                        </div>
                                    ),
                                }))}
                                labelRender={({ value }) => {
                                    const found = DRAMA_GRID_LAYOUTS.find((l) => l.id === value);
                                    return <span>{found?.name || value}</span>;
                                }}
                            />
                        </div>
                    ) : null}

                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-stone-700 dark:text-stone-300">图片分辨率</div>
                        <Select
                            className="w-full"
                            value={settings.imageScale}
                            options={SCALE_OPTIONS}
                            onChange={(imageScale) => patchSettings({ imageScale })}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-stone-700 dark:text-stone-300">图片视频比例</div>
                        <Select
                            className="w-full"
                            value={settings.videoRatio}
                            options={RATIO_OPTIONS}
                            onChange={(ratio) => patchSettings({ imageRatio: ratio, videoRatio: ratio })}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-stone-700 dark:text-stone-300">视频模型</div>
                        <ModelPicker
                            config={config}
                            capability="video"
                            fullWidth
                            value={settings.videoModel}
                            onChange={(videoModel) => patchSettings({ videoModel })}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <div className="text-xs font-medium text-stone-700 dark:text-stone-300">视频分辨率</div>
                        <Select
                            className="w-full"
                            value={settings.videoResolution}
                            options={resolutionOptions}
                            onChange={(videoResolution) => patchSettings({ videoResolution })}
                        />
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                        <div className="text-xs font-medium text-stone-700 dark:text-stone-300">单条分镜时长</div>
                        <div className="grid grid-cols-2 gap-2.5">
                            {([
                                [15, "10~15s/条 · 常规快节奏"],
                                [30, "20~30s/条 · 多镜合并长分镜"],
                            ] as const).map(([sec, desc]) => {
                                const active = shotUnitTarget === sec;
                                return (
                                    <button
                                        key={sec}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => patchSettings(patchDramaShotUnitTarget(settings, sec))}
                                        className={cn(
                                            "flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition",
                                            active
                                                ? "border-amber-500/80 bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-300"
                                                : "border-stone-200/80 bg-stone-50/50 text-stone-700 hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900/40 dark:text-stone-300 dark:hover:border-stone-700",
                                        )}
                                    >
                                        <span className="flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                                            {active ? <Check className="size-3.5" /> : null}
                                            <span>{sec}s</span>
                                        </span>
                                        <span className="text-[11px] opacity-75">{desc}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
