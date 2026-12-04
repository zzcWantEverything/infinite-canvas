import { characterStyleOf, NO_TEXT_RULE, sceneImagePrompt } from "@/config/character-styles";
import type { DramaGridLayout, DramaSceneStyleId, DramaShot, DramaStylePreset } from "@/types/drama";

export const DRAMA_STYLE_PRESETS: DramaStylePreset[] = [
    {
        id: "realistic-modern",
        name: "真人现代短剧",
        subtitle: "真人短剧电影级质感",
        prompt: "真人现代短剧电影级实拍质感，8K超高清，电影宽银幕摄影风格，自然环境光影与真实肤质纹理，服装质感细腻，浅景深写实人物",
        gradient: "from-amber-900/80 via-stone-900 to-zinc-950",
        coverImage: "/drama-styles/realistic-modern.webp",
    },
    {
        id: "retro-era",
        name: "年代怀旧短剧",
        subtitle: "八九十年代年代剧",
        prompt: "八九十年代国产年代剧实拍质感，暖黄怀旧胶片色调，轻微胶片颗粒感，复古街景陈设与年代服装还原，自然柔和光影",
        gradient: "from-orange-900/75 via-amber-950 to-stone-950",
        coverImage: "/drama-styles/retro-era.webp",
    },
    {
        id: "guofeng-3d",
        name: "国风3D动漫",
        subtitle: "国风3D CG写实画风",
        prompt: "顶级国风3D CG动画电影画风，东方古典美学，高精度角色建模与飘逸丝绸布料解算，体积光与古风建筑光影层次",
        gradient: "from-yellow-800/75 via-stone-900 to-slate-950",
        coverImage: "/drama-styles/guofeng-3d.webp",
    },
    {
        id: "jpkr-25d",
        name: "日韩风-2.5D唯美幻想CG",
        subtitle: "韩系网游CG级别",
        prompt: "日韩系2.5D唯美幻想CG插画级画风，精致五官光影渲染，梦幻粒子光效，通透色彩与华丽奇幻服饰细节",
        gradient: "from-fuchsia-900/70 via-purple-950 to-slate-950",
        coverImage: "/drama-styles/jpkr-25d.webp",
    },
    {
        id: "minguo-wkw",
        name: "民国旧影-王家卫",
        subtitle: "民国老上海复古调色",
        prompt: "民国老上海复古电影质感，浓郁琥珀与墨绿霓虹撞色，柔和晕影与浅景深抽帧氛围，旗袍长衫与复古暖灯光影",
        gradient: "from-amber-800/80 via-emerald-950 to-stone-950",
        coverImage: "/drama-styles/minguo-wkw.webp",
    },
    {
        id: "ancient-live",
        name: "古风真人短剧",
        subtitle: "中式正剧考究质感",
        prompt: "中式古装真人正剧影视实拍质感，考究汉服唐宋制式刺绣纹理，自然日光与烛火氛围光，电影级古建实景构图",
        gradient: "from-rose-950/80 via-stone-900 to-neutral-950",
        coverImage: "/drama-styles/ancient-live.webp",
    },
    {
        id: "xianxia-cg",
        name: "玄幻修仙风格",
        subtitle: "东方玄幻3D CG",
        prompt: "东方玄幻修仙3D CG风格，仙山云海与灵气光效，飘逸仙袍与法器质感，史诗级影视打光与高精细度建模",
        gradient: "from-cyan-900/75 via-slate-900 to-zinc-950",
        coverImage: "/drama-styles/xianxia-cg.webp",
    },
    {
        id: "cantonese-live",
        name: "粤语真人短剧",
        subtitle: "港粤都市粤语对白",
        prompt: "现代港粤都市真人实拍风格，真实城市夜景霓虹与街景烟火气，自然胶片质感，粤语对白与生活化表演节奏",
        gradient: "from-sky-900/75 via-slate-900 to-neutral-950",
        coverImage: "/drama-styles/cantonese-live.webp",
    },
    {
        id: "documentary",
        name: "纪录片写实",
        subtitle: "电影机实拍的纪实质感",
        prompt: "电影机实拍纪录片纪实质感，自然手持微晃呼吸感，真实环境原生态光线，无过度修饰的皮肤与环境细节",
        gradient: "from-stone-700/80 via-stone-900 to-zinc-950",
        coverImage: "/drama-styles/documentary.webp",
    },
    {
        id: "cn-handdrawn",
        name: "中国学派手绘动画",
        subtitle: "八十年代国产经典手绘动画",
        prompt: "八十年代中国美术电影学派手绘水墨重彩动画风格，传统国画线条与工笔设色，典雅东方构图与纸本肌理",
        gradient: "from-teal-900/75 via-stone-900 to-neutral-950",
        coverImage: "/drama-styles/cn-handdrawn.webp",
    },
    {
        id: "hk-90s",
        name: "港剧年代风",
        subtitle: "九十年代港剧画面，粤语对白",
        prompt: "九十年代经典港剧胶片画面质感，复古暖青调色，香港茶餐厅与旧楼街道氛围，自然打光与粤语对白",
        gradient: "from-orange-800/75 via-zinc-900 to-stone-950",
        coverImage: "/drama-styles/hk-90s.webp",
    },
    {
        id: "kids-3d",
        name: "儿童动画风格",
        subtitle: "童趣色彩鲜艳",
        prompt: "皮克斯级3D儿童动画电影风格，色彩明快饱和，圆润可爱的角色比例与柔软毛发材质，温暖柔和全局光照",
        gradient: "from-violet-800/75 via-indigo-950 to-slate-950",
        coverImage: "/drama-styles/kids-3d.webp",
    },
    {
        id: "anime-2d",
        name: "动漫风格",
        subtitle: "二次元动漫",
        prompt: "精品日系二次元2D动漫风格，精致赛璐璐上色与通透光影，干净利落线条，富有表现力的眼神与华丽场景背景",
        gradient: "from-pink-900/70 via-rose-950 to-zinc-950",
        coverImage: "/drama-styles/anime-2d.webp",
    },
    {
        id: "jp-cel",
        name: "日系赛璐璐风",
        subtitle: "日系赛璐璐2D手绘",
        prompt: "经典日系赛璐璐2D手绘动画质感，清晰硬朗描线与高对比赛璐璐阴影，霓虹街头与戏剧性镜头构图",
        gradient: "from-blue-800/75 via-purple-950 to-zinc-950",
        coverImage: "/drama-styles/jp-cel.webp",
    },
    {
        id: "new-cn-horror",
        name: "新中式怪谈",
        subtitle: "中式民俗悬疑",
        prompt: "新中式民俗怪谈悬疑风格，冷暗青灰与幽暗红灯笼光影对比，中式老宅雾气弥漫，压抑诡谲的电影级氛围",
        gradient: "from-emerald-950/90 via-slate-950 to-black",
        coverImage: "/drama-styles/new-cn-horror.webp",
    },
    {
        id: "daily-vlog",
        name: "现代日常 Vlog 风",
        subtitle: "日常生活Vlog式",
        prompt: "现代都市日常生活Vlog实拍质感，明亮通透的自然窗光，真实居家生活场景与轻松自然的抓拍机位",
        gradient: "from-lime-900/60 via-stone-800 to-stone-950",
        coverImage: "/drama-styles/daily-vlog.webp",
    },
    {
        id: "modern-suspense",
        name: "现代悬疑电影",
        subtitle: "犯罪悬疑电影质感",
        prompt: "现代犯罪悬疑院线电影质感，冷峻低饱和蓝灰影调，强明暗反差硬光，紧凑凌厉的压迫感构图与真实汗水肌理",
        gradient: "from-slate-800/85 via-zinc-900 to-black",
        coverImage: "/drama-styles/modern-suspense.webp",
    },
    {
        id: "western-urban",
        name: "欧美都市风格",
        subtitle: "院线电影级欧美质感",
        prompt: "好莱坞院线级现代欧美都市电影画风，宽动态范围电影调色，高楼落地窗都市夜景虚化光斑，高级质感服化道",
        gradient: "from-indigo-900/75 via-slate-900 to-zinc-950",
        coverImage: "/drama-styles/western-urban.webp",
    },
    {
        id: "chibi-cute",
        name: "Q版萌系风格",
        subtitle: "2-3头身Q版萌系",
        prompt: "2-3头身Q版萌系插画与盲盒手办质感，清新柔和马卡龙色调，大眼灵动表情，治愈可爱的轻量背景",
        gradient: "from-rose-700/70 via-amber-900/80 to-stone-950",
        coverImage: "/drama-styles/chibi-cute.webp",
    },
    {
        id: "american-comic",
        name: "硬核美漫风",
        subtitle: "顶级美式漫画风格",
        prompt: "硬核美式超级英雄漫画风格，粗犷有力墨线交叉排线阴影，高饱和戏剧冲突色彩与强烈透视张力",
        gradient: "from-red-900/80 via-amber-950 to-zinc-950",
        coverImage: "/drama-styles/american-comic.webp",
    },
];

export const DEFAULT_DRAMA_STYLE = DRAMA_STYLE_PRESETS[0];

export function dramaStyleOf(styleId: string | undefined, customStyles: DramaStylePreset[] = []): DramaStylePreset {
    return (
        customStyles.find((item) => item.id === styleId) ||
        DRAMA_STYLE_PRESETS.find((item) => item.id === styleId) ||
        DEFAULT_DRAMA_STYLE
    );
}

export type DramaSceneStyleOption = {
    id: DramaSceneStyleId;
    name: string;
    description: string;
    aspectRatio: string;
};

export const DRAMA_SCENE_STYLES: DramaSceneStyleOption[] = [
    {
        id: "single",
        name: "单一场景视图",
        description: "一张完整场景画面，不分镜、不分格、不拼接",
        aspectRatio: "16:9",
    },
    {
        id: "fourView",
        name: "场景四视图",
        description: "同一场景的四个一致视角参考",
        aspectRatio: "16:9",
    },
    {
        id: "sheet",
        name: "场景资产图板",
        description: "左侧主景 + 右侧角度、局部与细节参考",
        aspectRatio: "16:9",
    },
    {
        id: "concept",
        name: "场景概念图",
        description: "工程视角、光影氛围、核心物品与标准色卡",
        aspectRatio: "16:9",
    },
];

export function dramaSceneStyleOf(id: DramaSceneStyleId | string | undefined): DramaSceneStyleOption {
    return DRAMA_SCENE_STYLES.find((item) => item.id === id) ?? DRAMA_SCENE_STYLES[0];
}

export type DramaGridLayoutOption = {
    id: DramaGridLayout;
    name: string;
    description: string;
    promptRule: string;
};

export const DRAMA_GRID_LAYOUTS: DramaGridLayoutOption[] = [
    {
        id: "storyboard",
        name: "故事板分镜",
        description: "专业故事板布局，适合剧情叙事",
        promptRule: "输出一张专业影视故事板分镜图板，按时间顺序排列 4~6 个连续关键帧画面，构图有主次与景别节奏。",
    },
    {
        id: "single",
        name: "单个分镜",
        description: "每次生成一张完整的分镜图片，适合精细控制每个画面",
        promptRule: "严格输出单张完整独立画面，不分格、不拼接、不加边框，精准呈现该分镜的核心构图与光影。",
    },
    {
        id: "grid4",
        name: "四宫格分镜",
        description: "一次生成四格分镜，适合快节奏动作场景",
        promptRule: "输出一张四宫格分镜图（2 列 × 2 行），按时间顺序从左到右、从上到下展示同一镜头/场次的 4 个连续关键瞬间，格间细线分隔。",
    },
    {
        id: "grid6",
        name: "六宫格分镜",
        description: "一次生成六格分镜，平衡叙事节奏与细节展示",
        promptRule: "输出一张六宫格分镜图（3 列 × 2 行），按时间顺序从左到右、从上到下展示 6 个连续关键瞬间，格间均匀细线分隔。",
    },
    {
        id: "grid9",
        name: "九宫格分镜",
        description: "一次生成九格分镜，适合快速推进剧情或多视角展示",
        promptRule: "输出一张九宫格分镜图（3 列 × 3 行），按时间顺序从左到右、从上到下展示 9 个连续关键瞬间，格间均匀细线分隔。",
    },
];

export function dramaGridLayoutOf(id: DramaGridLayout | string | undefined): DramaGridLayoutOption {
    return DRAMA_GRID_LAYOUTS.find((item) => item.id === id) ?? DRAMA_GRID_LAYOUTS[2];
}

/** 角色生图提示词：复用既有角色样式模板，并按开关决定是否在角落带干净的角色名称标注。 */
export function dramaCharacterImagePrompt(input: {
    name: string;
    description: string;
    filmStyle: string;
    styleId?: string;
    showRoleName?: boolean;
}): string {
    const base = characterStyleOf(input.styleId).prompt({
        name: input.name,
        description: input.description,
        filmStyle: input.filmStyle,
    });
    if (input.showRoleName) {
        return `${base}\n仅在画面左上角用极简干净的无衬线中文标注角色名称「${input.name}」，除此以外画面中不要出现任何说明文字、英文、水印、Logo 或乱码。`;
    }
    return `${base}\n${NO_TEXT_RULE}`;
}

/** 场景生图提示词：支持单一视图、四视图、资产图板、概念图 4 种场景版式，严禁人物。 */
export function dramaSceneImagePrompt(input: {
    name: string;
    description: string;
    filmStyle: string;
    sceneStyleId?: DramaSceneStyleId;
}): string {
    if (!input.sceneStyleId || input.sceneStyleId === "single") {
        return sceneImagePrompt({
            name: input.name,
            description: input.description,
            filmStyle: input.filmStyle,
        });
    }
    const styleRule =
        input.sceneStyleId === "fourView"
            ? "生成同一空场景的四视图（2 列 × 2 行）：正面全景、反向视角、侧面视角、高位俯视视角；四格建筑结构、装修材质、色温光线必须严格一致。"
            : input.sceneStyleId === "sheet"
              ? "生成场景资产图板：左侧 60% 为空场景完整主景全貌，右侧 40% 上下并排 2 处局部空间视角与关键材质细节放大参考。"
              : "生成场景概念设定图：主视角呈现完整空场景空间纵深、主光源氛围与核心陈设，边缘可附一组无文字的材质/色卡色块。";
    return [
        styleRule,
        "画面中不要出现任何人物、人体、面部、手部或动物。",
        `场景名称：${input.name}`,
        input.description ? `场景描述：${input.description}` : "",
        input.filmStyle ? `摄影质感与光影：${input.filmStyle}` : "",
        NO_TEXT_RULE,
    ]
        .filter(Boolean)
        .join("\n");
}

/** 分镜图生图提示词：按所选宫格布局拼接画面描述与风格。 */
export function dramaShotGridPrompt(shot: Pick<DramaShot, "imagePrompt" | "scriptText" | "videoPrompt">, filmStyle: string, gridLayout: DramaGridLayout): string {
    const layout = dramaGridLayoutOf(gridLayout);
    const body = shot.imagePrompt?.trim() || shot.scriptText?.trim() || shot.videoPrompt?.trim() || "电影分镜画面";
    return [
        filmStyle ? `风格：${filmStyle}` : "",
        layout.promptRule,
        body,
        NO_TEXT_RULE,
    ]
        .filter(Boolean)
        .join("\n");
}

const CN_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

export function chineseEpisodeTitle(index: number): string {
    if (index >= 1 && index <= 10) return `第${CN_DIGITS[index]}集`;
    return `第${index}集`;
}

export function formatRelativeTime(unixSeconds: number): string {
    if (!unixSeconds) return "刚刚";
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds);
    if (diff < 60) return "刚刚";
    if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}天前`;
    const date = new Date(unixSeconds * 1000);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
