import { useState } from "react";
import { App, Button, Input, Modal, Popconfirm } from "antd";
import { Check, Loader2, Plus, Sparkles, Trash2, Wand2 } from "lucide-react";
import { nanoid } from "nanoid";

import { DRAMA_STYLE_PRESETS } from "@/config/drama-styles";
import { cn } from "@/lib/utils";
import { generateDramaStyleCover } from "@/services/api/drama";
import type { AiConfig } from "@/stores/use-config-store";
import type { DramaStylePreset } from "@/types/drama";

type StylePickerModalProps = {
    open: boolean;
    selectedStyleId: string;
    customStyles: DramaStylePreset[];
    config?: AiConfig;
    imageModel?: string;
    onSelect: (style: DramaStylePreset) => void;
    onAddCustom: (style: DramaStylePreset) => void;
    onUpdateCustom?: (style: DramaStylePreset) => void;
    onDeleteCustom: (id: string) => void;
    onCancel: () => void;
};

export function StylePickerModal({
    open,
    selectedStyleId,
    customStyles,
    config,
    imageModel,
    onSelect,
    onAddCustom,
    onUpdateCustom,
    onDeleteCustom,
    onCancel,
}: StylePickerModalProps) {
    const { message } = App.useApp();
    const [createOpen, setCreateOpen] = useState(false);
    const [customName, setCustomName] = useState("");
    const [customPrompt, setCustomPrompt] = useState("");
    const [customCover, setCustomCover] = useState<{ url: string; storageKey: string } | null>(null);
    const [generatingCreateCover, setGeneratingCreateCover] = useState(false);
    const [generatingById, setGeneratingById] = useState<Record<string, boolean>>({});

    const handleCreate = () => {
        const name = customName.trim();
        const prompt = customPrompt.trim();
        if (!name || !prompt) return;
        const created: DramaStylePreset = {
            id: `custom-${nanoid(8)}`,
            name,
            subtitle: "自定义风格",
            prompt,
            isCustom: true,
            ...(customCover ? { coverImage: customCover.url, coverStorageKey: customCover.storageKey } : {}),
        };
        onAddCustom(created);
        onSelect(created);
        setCustomName("");
        setCustomPrompt("");
        setCustomCover(null);
        setCreateOpen(false);
        onCancel();
    };

    const handleGenerateForCreate = async () => {
        if (!config) return;
        if (!customPrompt.trim()) {
            message.warning("请先填写风格描述词");
            return;
        }
        setGeneratingCreateCover(true);
        try {
            const media = await generateDramaStyleCover(
                config,
                { name: customName.trim() || "自定义风格", prompt: customPrompt.trim() },
                imageModel,
            );
            setCustomCover(media);
            message.success("已生成风格效果图");
        } catch (err) {
            message.error(err instanceof Error ? err.message : "生成风格效果图失败");
        } finally {
            setGeneratingCreateCover(false);
        }
    };

    const handleGenerateForExisting = async (style: DramaStylePreset) => {
        if (!config || !onUpdateCustom) return;
        setGeneratingById((prev) => ({ ...prev, [style.id]: true }));
        try {
            const media = await generateDramaStyleCover(config, style, imageModel);
            const updated: DramaStylePreset = {
                ...style,
                coverImage: media.url,
                coverStorageKey: media.storageKey,
            };
            onUpdateCustom(updated);
            message.success(`「${style.name}」效果图已生成`);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "生成风格效果图失败");
        } finally {
            setGeneratingById((prev) => ({ ...prev, [style.id]: false }));
        }
    };

    return (
        <>
            <Modal open={open} title={null} footer={null} width={920} onCancel={onCancel} destroyOnHidden>
                <div className="space-y-5 pt-1">
                    <div>
                        <h3 className="text-lg font-semibold text-stone-900 dark:text-stone-100">选择画面风格</h3>
                        <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                            选择一种风格来定义你的作品视觉质感，或创建自定义风格
                        </p>
                    </div>

                    <div className="space-y-3">
                        <div className="flex items-center gap-2 text-xs font-semibold text-stone-700 dark:text-stone-200">
                            <span className="h-3.5 w-1 rounded-full bg-amber-500" />
                            <span>预设风格</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                            {DRAMA_STYLE_PRESETS.map((style) => {
                                const active = style.id === selectedStyleId;
                                return (
                                    <button
                                        key={style.id}
                                        type="button"
                                        onClick={() => {
                                            onSelect(style);
                                            onCancel();
                                        }}
                                        className={cn(
                                            "group relative flex h-28 cursor-pointer flex-col justify-end overflow-hidden rounded-xl border bg-gradient-to-br p-3 text-left transition-all",
                                            style.gradient || "from-stone-800 to-zinc-950",
                                            active
                                                ? "border-amber-400 ring-2 ring-amber-500/40"
                                                : "border-stone-200/40 hover:border-amber-400/60 dark:border-stone-700/70",
                                        )}
                                    >
                                        {style.coverImage ? (
                                            <>
                                                <img
                                                    src={style.coverImage}
                                                    alt={style.name}
                                                    loading="lazy"
                                                    className="pointer-events-none absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-105"
                                                />
                                                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/10" />
                                            </>
                                        ) : null}
                                        {active ? (
                                            <span
                                                className="absolute right-2 top-2 z-10 flex size-5 items-center justify-center rounded-full bg-amber-500 shadow"
                                                style={{ color: "#fff" }}
                                            >
                                                <Check className="size-3" />
                                            </span>
                                        ) : null}
                                        <span className="relative z-10 text-xs font-semibold leading-snug drop-shadow-sm" style={{ color: "#fff" }}>
                                            {style.name}
                                        </span>
                                        <span className="relative z-10 mt-0.5 line-clamp-1 text-[10px]" style={{ color: "rgba(255,255,255,0.78)" }}>
                                            {style.subtitle}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="space-y-3 border-t border-stone-200/70 pt-4 dark:border-stone-800">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-semibold text-stone-700 dark:text-stone-200">
                                <span className="h-3.5 w-1 rounded-full bg-violet-500" />
                                <span>自定义风格</span>
                            </div>
                            <Button size="small" icon={<Plus className="size-3.5" />} onClick={() => setCreateOpen(true)}>
                                新建风格
                            </Button>
                        </div>

                        {customStyles.length ? (
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                                {customStyles.map((style) => {
                                    const active = style.id === selectedStyleId;
                                    const hasCover = Boolean(style.coverImage);
                                    const isGen = Boolean(generatingById[style.id]);
                                    return (
                                        <div
                                            key={style.id}
                                            className={cn(
                                                "group relative flex h-28 cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-3 transition-all",
                                                hasCover
                                                    ? "border-stone-200/40 bg-stone-900 dark:border-stone-700/70"
                                                    : "border-stone-200/80 bg-stone-50/70 hover:border-violet-400/60 dark:border-stone-800 dark:bg-stone-900/50",
                                                active
                                                    ? "border-violet-500 ring-2 ring-violet-500/35"
                                                    : "",
                                            )}
                                            onClick={() => {
                                                onSelect(style);
                                                onCancel();
                                            }}
                                        >
                                            {hasCover ? (
                                                <>
                                                    <img
                                                        src={style.coverImage}
                                                        alt={style.name}
                                                        loading="lazy"
                                                        className="pointer-events-none absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-105"
                                                    />
                                                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/15" />
                                                </>
                                            ) : null}

                                            <div className="relative z-10 flex items-start justify-between gap-1">
                                                {hasCover ? (
                                                    active ? (
                                                        <span
                                                            className="flex size-5 items-center justify-center rounded-full bg-violet-500 shadow"
                                                            style={{ color: "#fff" }}
                                                        >
                                                            <Check className="size-3" />
                                                        </span>
                                                    ) : (
                                                        <span />
                                                    )
                                                ) : (
                                                    <Wand2 className="size-4 text-violet-500" />
                                                )}

                                                <div className="flex items-center gap-1">
                                                    {config && onUpdateCustom ? (
                                                        <button
                                                            type="button"
                                                            disabled={isGen}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                void handleGenerateForExisting(style);
                                                            }}
                                                            style={hasCover ? { color: "#fff" } : undefined}
                                                            className={cn(
                                                                "cursor-pointer rounded p-1 transition",
                                                                isGen ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                                                                hasCover
                                                                    ? "bg-black/55 hover:bg-black/75"
                                                                    : "text-stone-400 hover:bg-violet-500/10 hover:text-violet-600 dark:hover:text-violet-400",
                                                            )}
                                                            title={hasCover ? "重新生成效果图" : "AI 生成效果图"}
                                                        >
                                                            {isGen ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                                                        </button>
                                                    ) : null}

                                                    <Popconfirm
                                                        title="删除此自定义风格？"
                                                        okText="删除"
                                                        cancelText="取消"
                                                        onConfirm={(e) => {
                                                            e?.stopPropagation();
                                                            onDeleteCustom(style.id);
                                                        }}
                                                    >
                                                        <button
                                                            type="button"
                                                            onClick={(e) => e.stopPropagation()}
                                                            style={hasCover ? { color: "#fff" } : undefined}
                                                            className={cn(
                                                                "cursor-pointer rounded p-1 opacity-0 transition group-hover:opacity-100",
                                                                hasCover
                                                                    ? "bg-black/55 hover:bg-rose-600/80"
                                                                    : "text-stone-400 hover:bg-rose-500/10 hover:text-rose-500",
                                                            )}
                                                            title="删除"
                                                        >
                                                            <Trash2 className="size-3.5" />
                                                        </button>
                                                    </Popconfirm>
                                                </div>
                                            </div>

                                            <div className="relative z-10">
                                                <div
                                                    className={cn(
                                                        "truncate text-xs font-semibold",
                                                        hasCover ? "drop-shadow-sm" : "text-stone-900 dark:text-stone-100",
                                                    )}
                                                    style={hasCover ? { color: "#fff" } : undefined}
                                                >
                                                    {style.name}
                                                </div>
                                                <div
                                                    className={cn(
                                                        "mt-0.5 line-clamp-2 text-[10px]",
                                                        hasCover ? "" : "text-stone-500 dark:text-stone-400",
                                                    )}
                                                    style={hasCover ? { color: "rgba(255,255,255,0.78)" } : undefined}
                                                >
                                                    {style.prompt}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="rounded-xl border border-dashed border-stone-200 py-5 text-center text-xs text-stone-400 dark:border-stone-800 dark:text-stone-500">
                                暂无自定义风格，点击右上角「新建风格」添加专属视觉预设
                            </div>
                        )}
                    </div>
                </div>
            </Modal>

            <Modal
                open={createOpen}
                title="创建自定义风格"
                width={520}
                onCancel={() => {
                    setCreateOpen(false);
                    setCustomCover(null);
                }}
                destroyOnHidden
                footer={[
                    <Button
                        key="cancel"
                        onClick={() => {
                            setCreateOpen(false);
                            setCustomCover(null);
                        }}
                    >
                        取消
                    </Button>,
                    <Button key="ok" type="primary" disabled={!customName.trim() || !customPrompt.trim()} onClick={handleCreate}>
                        创建风格
                    </Button>,
                ]}
            >
                <div className="space-y-4 pt-2">
                    <label className="block space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                        <span>风格名称</span>
                        <Input
                            value={customName}
                            maxLength={20}
                            showCount
                            placeholder="例如：我的专属风格"
                            onChange={(e) => setCustomName(e.target.value)}
                        />
                    </label>
                    <label className="block space-y-1.5 text-xs font-medium text-stone-700 dark:text-stone-300">
                        <span>风格描述词</span>
                        <Input.TextArea
                            value={customPrompt}
                            maxLength={500}
                            showCount
                            rows={4}
                            placeholder="例如：UE5 电影级超写实 3D，体积光，皮肤次表面散射，暗调高反差电影质感"
                            onChange={(e) => setCustomPrompt(e.target.value)}
                        />
                    </label>

                    {config ? (
                        <div className="space-y-2 rounded-xl border border-stone-200/80 bg-stone-50/60 p-3 dark:border-stone-800 dark:bg-stone-900/40">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-stone-600 dark:text-stone-300">风格封面效果图（可选）</span>
                                <Button
                                    size="small"
                                    icon={<Sparkles className="size-3.5" />}
                                    loading={generatingCreateCover}
                                    disabled={!customPrompt.trim()}
                                    onClick={() => void handleGenerateForCreate()}
                                >
                                    {customCover ? "重新生成" : "AI 生成效果图"}
                                </Button>
                            </div>
                            {customCover?.url ? (
                                <div className="aspect-[16/10] w-48 overflow-hidden rounded-lg border border-stone-200 dark:border-stone-700">
                                    <img src={customCover.url} alt="" className="size-full object-cover" />
                                </div>
                            ) : (
                                <p className="text-[11px] text-stone-400 dark:text-stone-500">
                                    可根据描述词用站点生图模型自动生成一张 16:9 封面效果图
                                </p>
                            )}
                        </div>
                    ) : null}
                </div>
            </Modal>
        </>
    );
}
