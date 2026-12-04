import { useState } from "react";
import { Button, Drawer, Popconfirm, Select, Switch, Tag, Tooltip } from "antd";
import {
    ArrowRight,
    Check,
    Loader2,
    Map as MapIcon,
    Music,
    Package,
    Pencil,
    Plus,
    Sparkles,
    Trash2,
    TriangleAlert,
    User,
} from "lucide-react";

import { CharacterStyleSelect, copyImageScaleOptions } from "@/components/copy/copy-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { characterStyleOf } from "@/config/character-styles";
import { DRAMA_SCENE_STYLES } from "@/config/drama-styles";
import { cn } from "@/lib/utils";
import { normalizeDramaShotUnitTarget, patchDramaShotUnitTarget } from "@/services/api/drama";
import type { AiConfig } from "@/stores/use-config-store";
import type { DramaAsset, DramaAssetSection, DramaEpisode, DramaGenSettings, DramaSceneStyleId } from "@/types/drama";

type EpisodeStepAssetsProps = {
    config: AiConfig;
    episode: DramaEpisode;
    projectLibrary: { roles: DramaAsset[]; scenes: DramaAsset[]; items: DramaAsset[] };
    assetRunning: Record<string, boolean>;
    assetErrors: Record<string, string>;
    batchGenerating: boolean;
    splittingShots: boolean;
    onUpdateSettings: (patch: Partial<DramaGenSettings>) => void;
    onBatchGenerateImages: () => void;
    onGenerateAssetImage: (section: DramaAssetSection, asset: DramaAsset) => void;
    onAddAsset: (section: DramaAssetSection) => void;
    onEditAsset: (section: DramaAssetSection, asset: DramaAsset) => void;
    onRemoveAsset: (section: DramaAssetSection, id: string) => void;
    onImportFromProjectLibrary: (section: DramaAssetSection, asset: DramaAsset) => void;
    onProceedToStoryboard: () => void;
    onPreviewImage: (url: string) => void;
};

const SECTION_META: Record<DramaAssetSection, { title: string; label: string; icon: typeof User }> = {
    roles: { title: "角色列表", label: "角色", icon: User },
    scenes: { title: "场景列表", label: "场景", icon: MapIcon },
    items: { title: "物品列表", label: "物品", icon: Package },
};

const toCssRatio = (ratio: string | undefined, fallback: string) => {
    const [w, h] = String(ratio || "").split(":").map(Number);
    return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? `${w} / ${h}` : fallback;
};

export function EpisodeStepAssets({
    config,
    episode,
    projectLibrary,
    assetRunning,
    assetErrors,
    batchGenerating,
    splittingShots,
    onUpdateSettings,
    onBatchGenerateImages,
    onGenerateAssetImage,
    onAddAsset,
    onEditAsset,
    onRemoveAsset,
    onImportFromProjectLibrary,
    onProceedToStoryboard,
    onPreviewImage,
}: EpisodeStepAssetsProps) {
    const [libraryDrawerSection, setLibraryDrawerSection] = useState<DramaAssetSection | null>(null);

    const roleRatio = characterStyleOf(episode.settings.characterStyle).aspectRatio;
    const disabled = batchGenerating || splittingShots;
    const shotUnitTarget = normalizeDramaShotUnitTarget(episode.settings.shotUnitTarget);
    const handleSelectShotUnit = (sec: 15 | 30) => {
        onUpdateSettings(patchDramaShotUnitTarget(episode.settings, sec));
    };

    const sceneStyleOptions = DRAMA_SCENE_STYLES.map((style) => ({
        value: style.id,
        label: (
            <div className="flex flex-col py-0.5">
                <span className="text-xs font-medium">{style.name}</span>
                <span className="text-[10px] opacity-60">{style.description}</span>
            </div>
        ),
    }));

    const renderSectionBlock = (section: DramaAssetSection, gridClass: string) => {
        const meta = SECTION_META[section];
        const Icon = meta.icon;
        const list = episode[section] || [];
        const ratio = section === "roles" ? roleRatio : "16:9";

        return (
            <section className="rounded-2xl border border-stone-200/70 bg-background p-4 dark:border-stone-800">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Icon className="size-4 text-amber-500" />
                        <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{meta.title}</h3>
                        <span className="text-xs text-stone-400 dark:text-stone-500">{list.length} 个{meta.label}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="small" icon={<Plus className="size-3.5" />} disabled={disabled} onClick={() => onAddAsset(section)}>
                            新增{meta.label}
                        </Button>
                        <Button size="small" icon={<Plus className="size-3.5" />} disabled={disabled} onClick={() => setLibraryDrawerSection(section)}>
                            从项目库添加
                        </Button>
                    </div>
                </div>

                {list.length ? (
                    <div className={gridClass}>
                        {list.map((item) => {
                            const running = Boolean(assetRunning[item.id]);
                            const error = assetErrors[item.id];
                            return (
                                <div
                                    key={item.id}
                                    className="group flex flex-col overflow-hidden rounded-xl border border-stone-200/80 bg-stone-50/40 transition hover:border-stone-300 dark:border-stone-800 dark:bg-stone-900/30 dark:hover:border-stone-700"
                                >
                                    <div
                                        className="relative flex w-full items-center justify-center overflow-hidden bg-stone-100 dark:bg-stone-900"
                                        style={{ aspectRatio: toCssRatio(ratio, "16 / 9") }}
                                    >
                                        {item.image?.url ? (
                                            <img
                                                src={item.image.url}
                                                alt={item.name}
                                                onClick={() => onPreviewImage(item.image!.url)}
                                                className="h-full w-full cursor-zoom-in object-cover object-top"
                                            />
                                        ) : error ? (
                                            <div className="flex flex-col items-center gap-1 px-2 text-center">
                                                <TriangleAlert className="size-5 text-rose-500" />
                                                <span className="line-clamp-2 text-[10px] text-rose-500">{error}</span>
                                            </div>
                                        ) : (
                                            <Icon className="size-7 text-stone-300 dark:text-stone-700" />
                                        )}
                                        {item.padImage?.url ? (
                                            <span className="absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px]" style={{ color: "#fff" }}>
                                                垫图
                                            </span>
                                        ) : null}
                                        {running ? (
                                            <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-sm">
                                                <Loader2 className="size-5 animate-spin" style={{ color: "#fff" }} />
                                            </div>
                                        ) : null}
                                    </div>

                                    <div className="flex flex-1 flex-col p-2.5">
                                        <div className="flex items-center gap-1.5">
                                            <h4 className="truncate text-xs font-semibold text-stone-900 dark:text-stone-100">{item.name}</h4>
                                            {item.refAudio ? (
                                                <Tag className="m-0 inline-flex items-center gap-0.5 text-[10px]">
                                                    <Music className="size-2.5" />
                                                    音频
                                                </Tag>
                                            ) : null}
                                        </div>
                                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-stone-500 dark:text-stone-400">
                                            {item.description || "暂无描述"}
                                        </p>
                                        {section === "roles" && item.voice ? (
                                            <p className="mt-1 line-clamp-1 text-[10px] text-amber-600 dark:text-amber-400">
                                                音色: {item.voice}
                                            </p>
                                        ) : null}

                                        <div className="mt-auto flex items-center gap-1.5 pt-2.5">
                                            <Button
                                                size="small"
                                                className="flex-1"
                                                icon={<Sparkles className="size-3" />}
                                                loading={running}
                                                disabled={disabled}
                                                onClick={() => onGenerateAssetImage(section, item)}
                                            >
                                                {item.image ? "重新生成" : "生成图片"}
                                            </Button>
                                            <Button
                                                size="small"
                                                icon={<Pencil className="size-3" />}
                                                disabled={disabled}
                                                onClick={() => onEditAsset(section, item)}
                                            />
                                            <Popconfirm
                                                title={`删除「${item.name}」？`}
                                                okText="删除"
                                                cancelText="取消"
                                                onConfirm={() => onRemoveAsset(section, item.id)}
                                            >
                                                <Button size="small" danger icon={<Trash2 className="size-3" />} disabled={disabled} />
                                            </Popconfirm>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="rounded-xl border border-dashed border-stone-200 py-8 text-center text-xs text-stone-400 dark:border-stone-800">
                        暂无{meta.label}，可点击「新增{meta.label}」或「从项目库添加」
                    </div>
                )}
            </section>
        );
    };

    const drawerSection = libraryDrawerSection || "roles";
    const drawerList = projectLibrary[drawerSection] || [];
    const episodeNames = new Set((episode[drawerSection] || []).map((item) => item.name.trim()));
    const drawerMeta = SECTION_META[drawerSection];

    return (
        <>
            <div className="space-y-4">
                <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-stone-200/70 bg-background px-4 py-3 dark:border-stone-800">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                            <span className="text-[11px] text-stone-400">模型</span>
                            <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                            <ModelPicker
                                config={config}
                                capability="image"
                                value={episode.settings.imageModel}
                                disabled={disabled}
                                onChange={(imageModel) => onUpdateSettings({ imageModel })}
                                className="!border-0 !bg-transparent !px-1 !shadow-none"
                            />
                        </div>

                        <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                            <span className="text-[11px] text-stone-400">分辨率</span>
                            <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                            <Select
                                variant="borderless"
                                size="small"
                                className="!w-[72px]"
                                value={episode.settings.imageScale}
                                disabled={disabled}
                                options={copyImageScaleOptions}
                                onChange={(imageScale) => onUpdateSettings({ imageScale })}
                            />
                        </div>

                        <CharacterStyleSelect
                            value={episode.settings.characterStyle}
                            disabled={disabled}
                            onChange={(characterStyle) => onUpdateSettings({ characterStyle })}
                        />

                        <div className="flex h-9 items-center gap-1 rounded-xl border border-stone-200/70 bg-stone-50/60 pl-2.5 pr-1 dark:border-stone-800 dark:bg-stone-900/40">
                            <span className="text-[11px] text-stone-400">场景样式</span>
                            <span className="mx-1 h-3.5 w-px bg-stone-200 dark:bg-stone-700" />
                            <Select
                                variant="borderless"
                                size="small"
                                className="!w-[120px]"
                                value={episode.settings.sceneStyle}
                                disabled={disabled}
                                options={sceneStyleOptions}
                                popupMatchSelectWidth={false}
                                styles={{ popup: { root: { minWidth: 260 } } }}
                                labelRender={({ value }) => {
                                    const found = DRAMA_SCENE_STYLES.find((s) => s.id === value);
                                    return <span className="text-xs">{found?.name || value}</span>;
                                }}
                                onChange={(sceneStyle: DramaSceneStyleId) => onUpdateSettings({ sceneStyle })}
                            />
                        </div>

                        <div className="flex h-9 items-center gap-2 rounded-xl border border-stone-200/70 bg-stone-50/60 px-3 dark:border-stone-800 dark:bg-stone-900/40">
                            <span className="text-[11px] text-stone-500 dark:text-stone-400">角色名</span>
                            <Switch
                                size="small"
                                checked={episode.settings.showRoleName}
                                disabled={disabled}
                                onChange={(showRoleName) => onUpdateSettings({ showRoleName })}
                            />
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            icon={<Sparkles className="size-3.5" />}
                            loading={batchGenerating}
                            disabled={splittingShots}
                            onClick={onBatchGenerateImages}
                        >
                            批量生图
                        </Button>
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
                                            disabled={disabled}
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
                        <Button
                            type="primary"
                            icon={<ArrowRight className="size-3.5" />}
                            loading={splittingShots}
                            disabled={batchGenerating}
                            onClick={onProceedToStoryboard}
                        >
                            {episode.shots.length ? "进入智能分镜" : "下一步：分镜生成视频"}
                        </Button>
                    </div>
                </section>

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {renderSectionBlock("roles", "grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3")}
                    {renderSectionBlock("scenes", "grid grid-cols-1 gap-3 sm:grid-cols-2")}
                </div>

                {renderSectionBlock("items", "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6")}
            </div>

            <Drawer
                title={`从项目库添加${drawerMeta.label}`}
                open={Boolean(libraryDrawerSection)}
                onClose={() => setLibraryDrawerSection(null)}
                size={460}
                destroyOnHidden
            >
                <div className="space-y-3">
                    <div className="text-xs text-stone-400 dark:text-stone-500">
                        项目{drawerMeta.label}库共 {drawerList.length} 个
                    </div>
                    {drawerList.map((asset) => {
                        const exists = episodeNames.has(asset.name.trim());
                        return (
                            <div
                                key={asset.id}
                                className="flex items-center gap-3 rounded-xl border border-stone-200/80 bg-background p-2.5 dark:border-stone-800"
                            >
                                <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-stone-100 dark:bg-stone-900">
                                    {asset.image?.url ? (
                                        <img src={asset.image.url} alt={asset.name} className="h-full w-full object-cover object-top" />
                                    ) : (
                                        <span className="text-[10px] text-stone-400">无图</span>
                                    )}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                        <span className="truncate text-xs font-semibold text-stone-900 dark:text-stone-100">{asset.name}</span>
                                        {exists ? <Tag color="orange" className="m-0 text-[10px]">当前集已存在</Tag> : null}
                                    </div>
                                    <p className="mt-0.5 line-clamp-2 text-[11px] text-stone-500 dark:text-stone-400">
                                        {asset.description || "暂无描述"}
                                    </p>
                                </div>
                                <Button
                                    size="small"
                                    type={exists ? "default" : "primary"}
                                    disabled={exists}
                                    icon={exists ? <Check className="size-3" /> : <Plus className="size-3" />}
                                    onClick={() => onImportFromProjectLibrary(drawerSection, asset)}
                                >
                                    {exists ? "已存在" : "添加"}
                                </Button>
                            </div>
                        );
                    })}
                    {!drawerList.length ? (
                        <div className="rounded-xl border border-dashed border-stone-200 py-10 text-center text-xs text-stone-400 dark:border-stone-800">
                            项目{drawerMeta.label}库暂无内容，可在项目详情页或「总角色场景库」添加
                        </div>
                    ) : null}
                </div>
            </Drawer>
        </>
    );
}
