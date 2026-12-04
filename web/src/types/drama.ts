import type { CopyGenSettings, ShotOverride } from "@/components/copy/copy-settings-panel";

export type DramaCreationMode = "multi_ref" | "multi_grid";
export type DramaGridLayout = "storyboard" | "single" | "grid4" | "grid6" | "grid9";
export type DramaSceneStyleId = "single" | "fourView" | "sheet" | "concept";
export type DramaAssetSection = "roles" | "scenes" | "items";
export type DramaShotUnitTarget = 15 | 30;

export type DramaMedia = {
    url: string;
    storageKey: string;
};

export type DramaAudioRef = {
    url: string;
    storageKey: string;
    name: string;
    mimeType?: string;
    durationMs?: number;
};

export type DramaAsset = {
    id: string;
    name: string;
    description: string;
    /** 角色音色设定（仅角色使用） */
    voice?: string;
    image?: DramaMedia;
    /** 图生图垫图参考 */
    padImage?: DramaMedia;
    /** 角色参考音频（最长 15 秒，仅角色使用） */
    refAudio?: DramaAudioRef;
    /** 关联项目库或总库的来源资产 ID */
    sourceId?: string;
};

export type DramaStylePreset = {
    id: string;
    name: string;
    subtitle: string;
    prompt: string;
    isCustom?: boolean;
    gradient?: string;
    coverImage?: string;
    coverStorageKey?: string;
};

export type DramaGenSettings = CopyGenSettings & {
    sceneStyle: DramaSceneStyleId;
    showRoleName: boolean;
    gridLayout: DramaGridLayout;
    textModel: string;
    shotUnitTarget: DramaShotUnitTarget;
};

export type DramaShot = {
    id: string;
    scriptText: string;
    videoPrompt: string;
    imagePrompt: string;
    roles: string[];
    scenes: string[];
    items: string[];
    durationSeconds?: string;
    override?: ShotOverride;
    storyboardImage?: DramaMedia;
    video?: DramaMedia;
    imageHistory?: DramaMedia[];
    videoHistory?: DramaMedia[];
};

export type DramaEpisode = {
    id: string;
    index: number;
    title: string;
    description: string;
    step: 1 | 2 | 3;
    downloaded: boolean;
    styleId: string;
    styleName: string;
    stylePrompt: string;
    matchProjectLibrary: boolean;
    script: string;
    roles: DramaAsset[];
    scenes: DramaAsset[];
    items: DramaAsset[];
    shots: DramaShot[];
    settings: DramaGenSettings;
    updatedAt: number;
};

export type DramaProjectDoc = {
    version: 1;
    settings: DramaGenSettings;
    library: {
        roles: DramaAsset[];
        scenes: DramaAsset[];
        items: DramaAsset[];
    };
    episodes: DramaEpisode[];
};

export type DramaProjectSummary = {
    id: string;
    title: string;
    description: string;
    mode: DramaCreationMode;
    episode_count: number;
    doc_bytes: number;
    created_at: number;
    updated_at: number;
};

export type DramaProjectRecord = DramaProjectSummary & {
    doc: DramaProjectDoc;
};

export type DramaGlobalVaultDoc = {
    version: 1;
    roles: DramaAsset[];
    scenes: DramaAsset[];
    items: DramaAsset[];
    customStyles: DramaStylePreset[];
};
