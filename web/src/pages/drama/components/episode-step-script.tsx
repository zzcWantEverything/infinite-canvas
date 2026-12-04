import { App, Button, Checkbox, Input, Popconfirm } from "antd";
import { ArrowRight, Check, ChevronRight, Copy, Palette, Trash2, Wand2 } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { dramaStyleOf } from "@/config/drama-styles";
import { useCopyText } from "@/hooks/use-copy-text";
import { DRAMA_SCRIPT_MAX_CHARS } from "@/services/api/drama";
import type { AiConfig } from "@/stores/use-config-store";
import type { DramaEpisode, DramaStylePreset } from "@/types/drama";

type EpisodeStepScriptProps = {
    config: AiConfig;
    episode: DramaEpisode;
    customStyles: DramaStylePreset[];
    extracting: boolean;
    onUpdateEpisode: (patch: Partial<DramaEpisode>) => void;
    onOpenStylePicker: () => void;
    onExtractAssets: () => void;
    onSkipToAssets: () => void;
};

const SCRIPT_PLACEHOLDER = `支持以下输入方式：
• 完整剧本：直接粘贴完整的对话和场景描述
• 故事大纲：描述情节发展、人物关系、故事走向
• 创作灵感：提供简单想法，让 AI 帮你扩写识别

输入完成后，选择画面风格，点击「识别角色和场景」按钮。

示例：
【场景：云雾缭绕的仙山之巅】
李凡：师父，徒儿今日终于突破了筑基期！
师父：很好，接下来你要去历练江湖，完成试炼。`;

export function EpisodeStepScript({
    config,
    episode,
    customStyles,
    extracting,
    onUpdateEpisode,
    onOpenStylePicker,
    onExtractAssets,
    onSkipToAssets,
}: EpisodeStepScriptProps) {
    const { message } = App.useApp();
    const copyText = useCopyText();

    const activeStyle = dramaStyleOf(episode.styleId, customStyles);
    const hasExistingAssets = episode.roles.length > 0 || episode.scenes.length > 0 || episode.items.length > 0;
    const charCount = episode.script.length;
    const overLimit = charCount > DRAMA_SCRIPT_MAX_CHARS;

    return (
        <div className="space-y-4">
            <section className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 dark:text-stone-100">
                        <span>识别角色场景</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <Checkbox
                            checked={episode.matchProjectLibrary}
                            disabled={extracting}
                            onChange={(e) => onUpdateEpisode({ matchProjectLibrary: e.target.checked })}
                        >
                            <span className="text-xs text-stone-600 dark:text-stone-300">从项目库匹配已有角色/场景</span>
                        </Checkbox>
                        <ModelPicker
                            config={config}
                            capability="text"
                            value={episode.settings.textModel}
                            disabled={extracting}
                            placeholder="文本模型"
                            className="!h-8 !min-w-[140px] !rounded-lg !text-xs"
                            onChange={(textModel) =>
                                onUpdateEpisode({
                                    settings: { ...episode.settings, textModel },
                                })
                            }
                        />
                        <Button
                            type="primary"
                            icon={<Wand2 className="size-3.5" />}
                            loading={extracting}
                            disabled={!episode.script.trim() || overLimit}
                            onClick={onExtractAssets}
                        >
                            识别角色和场景
                        </Button>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={onOpenStylePicker}
                    className="mt-3 flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-stone-200/80 bg-stone-50/70 p-3 text-left transition hover:border-amber-500/60 dark:border-stone-800 dark:bg-stone-900/40 dark:hover:border-amber-500/50"
                >
                    <div className="flex min-w-0 items-center gap-3">
                        {activeStyle.coverImage ? (
                            <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-200/60 dark:border-stone-700/60">
                                <img
                                    src={activeStyle.coverImage}
                                    alt={episode.styleName || activeStyle.name}
                                    className="size-full object-cover"
                                />
                            </div>
                        ) : (
                            <div
                                className={`flex size-11 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br ${
                                    activeStyle.gradient || "from-amber-700 to-stone-900"
                                }`}
                                style={{ color: "#fff" }}
                            >
                                <Palette className="size-5" />
                            </div>
                        )}
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <span className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                                    {episode.styleName || activeStyle.name}
                                </span>
                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                    点击切换风格
                                </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-stone-500 dark:text-stone-400">
                                {activeStyle.subtitle}
                            </p>
                        </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <Check className="size-4" />
                        <ChevronRight className="size-4 text-stone-400" />
                    </div>
                </button>

                <div className="mt-3 space-y-1.5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
                    <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">当前风格描述词</div>
                    <Input.TextArea
                        value={episode.stylePrompt}
                        autoSize={{ minRows: 2, maxRows: 4 }}
                        placeholder="输入或微调当前画面风格的视觉描述词"
                        onChange={(e) => onUpdateEpisode({ stylePrompt: e.target.value })}
                    />
                </div>
            </section>

            <section className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                        请输入你的灵感、故事概要或完整剧本
                    </span>
                    <div className="flex items-center gap-2">
                        <span
                            className={`text-xs tabular-nums ${
                                overLimit ? "font-semibold text-rose-500" : "text-stone-400 dark:text-stone-500"
                            }`}
                        >
                            {charCount} / {DRAMA_SCRIPT_MAX_CHARS} 字
                        </span>
                        <Button
                            size="small"
                            icon={<Copy className="size-3.5" />}
                            disabled={!episode.script.trim()}
                            onClick={() => copyText(episode.script, "剧本已复制")}
                        >
                            复制剧本
                        </Button>
                        {episode.script.trim() ? (
                            <Popconfirm
                                title="清空当前剧本内容？"
                                okText="清空"
                                cancelText="取消"
                                onConfirm={() => {
                                    onUpdateEpisode({ script: "" });
                                    message.info("已清空剧本");
                                }}
                            >
                                <Button size="small" danger icon={<Trash2 className="size-3.5" />}>
                                    清空
                                </Button>
                            </Popconfirm>
                        ) : null}
                    </div>
                </div>

                <Input.TextArea
                    value={episode.script}
                    autoSize={{ minRows: 12, maxRows: 24 }}
                    placeholder={SCRIPT_PLACEHOLDER}
                    onChange={(e) => onUpdateEpisode({ script: e.target.value })}
                    className="!leading-relaxed"
                />
                {overLimit ? (
                    <div className="mt-2 text-xs text-rose-500">
                        剧本字数已超过 {DRAMA_SCRIPT_MAX_CHARS} 字上限，请精简后再进行 AI 识别。
                    </div>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-stone-400 dark:text-stone-500">
                        支持粘贴完整剧本、故事梗概或简单创意，AI 将自动提取角色、场景与关键道具
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                        {hasExistingAssets ? (
                            <Button icon={<ArrowRight className="size-3.5" />} disabled={extracting} onClick={onSkipToAssets}>
                                进入角色场景 ({episode.roles.length}/{episode.scenes.length}/{episode.items.length})
                            </Button>
                        ) : null}
                        <Button
                            type="primary"
                            icon={<Wand2 className="size-3.5" />}
                            loading={extracting}
                            disabled={!episode.script.trim() || overLimit}
                            onClick={onExtractAssets}
                        >
                            识别角色和场景
                        </Button>
                    </div>
                </div>
            </section>
        </div>
    );
}
