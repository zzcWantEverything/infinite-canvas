import { useState } from "react";
import { Button, Input, Modal, Popconfirm } from "antd";
import { Check, Plus, Trash2, Wand2 } from "lucide-react";
import { nanoid } from "nanoid";

import { DRAMA_STYLE_PRESETS } from "@/config/drama-styles";
import { cn } from "@/lib/utils";
import type { DramaStylePreset } from "@/types/drama";

type StylePickerModalProps = {
    open: boolean;
    selectedStyleId: string;
    customStyles: DramaStylePreset[];
    onSelect: (style: DramaStylePreset) => void;
    onAddCustom: (style: DramaStylePreset) => void;
    onDeleteCustom: (id: string) => void;
    onCancel: () => void;
};

export function StylePickerModal({
    open,
    selectedStyleId,
    customStyles,
    onSelect,
    onAddCustom,
    onDeleteCustom,
    onCancel,
}: StylePickerModalProps) {
    const [createOpen, setCreateOpen] = useState(false);
    const [customName, setCustomName] = useState("");
    const [customPrompt, setCustomPrompt] = useState("");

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
        };
        onAddCustom(created);
        onSelect(created);
        setCustomName("");
        setCustomPrompt("");
        setCreateOpen(false);
        onCancel();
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
                                        {active ? (
                                            <span
                                                className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-full bg-amber-500"
                                                style={{ color: "#fff" }}
                                            >
                                                <Check className="size-3" />
                                            </span>
                                        ) : null}
                                        <span className="text-xs font-semibold leading-snug" style={{ color: "#fff" }}>
                                            {style.name}
                                        </span>
                                        <span className="mt-0.5 line-clamp-1 text-[10px]" style={{ color: "rgba(255,255,255,0.75)" }}>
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
                                    return (
                                        <div
                                            key={style.id}
                                            className={cn(
                                                "group relative flex h-28 cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-3 transition-all",
                                                active
                                                    ? "border-violet-500 bg-violet-500/10 ring-2 ring-violet-500/30"
                                                    : "border-stone-200/80 bg-stone-50/70 hover:border-violet-400/60 dark:border-stone-800 dark:bg-stone-900/50",
                                            )}
                                            onClick={() => {
                                                onSelect(style);
                                                onCancel();
                                            }}
                                        >
                                            <div className="flex items-start justify-between gap-1">
                                                <Wand2 className="size-4 text-violet-500" />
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
                                                        className="rounded p-1 text-stone-400 opacity-0 transition hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100"
                                                        title="删除"
                                                    >
                                                        <Trash2 className="size-3.5" />
                                                    </button>
                                                </Popconfirm>
                                            </div>
                                            <div>
                                                <div className="truncate text-xs font-semibold text-stone-900 dark:text-stone-100">{style.name}</div>
                                                <div className="mt-0.5 line-clamp-2 text-[10px] text-stone-500 dark:text-stone-400">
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
                onCancel={() => setCreateOpen(false)}
                destroyOnHidden
                footer={[
                    <Button key="cancel" onClick={() => setCreateOpen(false)}>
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
                </div>
            </Modal>
        </>
    );
}
