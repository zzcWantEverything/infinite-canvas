// 模型下拉框的分组规则。
//
// 目录里真正的卡片是 variant_group：几条线路名共享一张卡片，下拉框拿卡片名当分组标题
// （sd 2.5 / sd 2.0 / sd 2.0 Fast …）。但运营大多不建 variant_group，而是直接把分组写进
// 展示名 ——「高清视觉 · sd2.5 1080P」「近期上新 · sd2.5-V 720P」。
//
// 这种名字以前原样平铺在列表里，同一个前缀重复出现好几次（高清视觉 ×3、全能参考 ×4），
// 看上去是一堆互不相干的模型。这里把展示名在第一个「 · 」处切开当分组用，视觉效果与
// 真正的 variant_group 卡片一致：前缀做标题，剩下半截做条目名。
//
// 只做展示分组，不改取值：条目 value 仍是「渠道::模型名」，路由与计费不受影响。

/** 一条下拉项在目录里的元数据；目录没拉到（或模型没进目录）时 card / variantDisplayName 为 null。 */
export type ModelPickerOptionMeta = {
    /** 下拉框的取值，通常是「渠道::模型名」。 */
    value: string;
    /** 纯模型名，目录缺失时用它兜底做标题。 */
    name: string;
    /** 所属的 variant_group 卡片；单线路模型也是一张只有一条线路的卡片。 */
    card: { key: string; displayName: string; variantCount: number } | null;
    /** 这条线路在目录里的展示名。 */
    variantDisplayName: string | null;
    /** 列表排序用的估算单价（按次单价，或按秒单价×5）；未知为 null。 */
    sortPrice?: number | null;
    /** 计费方式（按次 / 按秒），用于视频下拉分组。 */
    billingUnit?: "call" | "second" | null;
};

export type ModelPickerGroup = {
    key: string;
    /** 分组标题；header 为 false 时改用整串展示名，这里只是兜底值。 */
    label: string;
    /** 是否需要渲染标题。单条目且名字已经能自解释时不加，避免每条都顶一个小标题。 */
    header: boolean;
    /** label 缺省时由调用方回退到完整展示名。 */
    items: Array<{ value: string; label?: string }>;
};

const DISPLAY_SEPARATOR = " · ";
const DYNAMIC_PROMO_PATTERN = /^model-\d+$/;
const PROMO_GROUP_LABEL = "特惠优选";
const PROMO_GROUP_KEY = `override:${PROMO_GROUP_LABEL}`;
// 同价时的优先展示顺序（主力容灾池排在同价排队线路之前，不覆盖价格升序）。
const PINNED_TOP_VIDEO_MODELS = [
    "seedance-2.5-flash",
    "sd-2.5-flash-720-fixed",
    "seedance-2.5-flash-fixed",
    "seedance-2.5-lite",
    "seedance_v2.5",
    "seedance-2.5-full",
    "seedance_v2.5_full",
    "seedance-2.5-stable",
];

type VideoGroupKey =
    | "video:2.5:call"
    | "video:2.5:second"
    | "video:express"
    | "video:2.0:call"
    | "video:2.0:second"
    | "video:other:call"
    | "video:other:second";

const VIDEO_GROUP_ORDER: ReadonlyArray<{ key: VideoGroupKey; label: string }> = [
    { key: "video:express", label: "超快特惠官渠 · 4分钟出片" },
    { key: "video:2.5:call", label: "Seedance 2.5 · 按次" },
    { key: "video:2.5:second", label: "Seedance 2.5 · 按秒" },
    { key: "video:2.0:call", label: "Seedance 2.0 · 按次" },
    { key: "video:2.0:second", label: "Seedance 2.0 · 按秒" },
    { key: "video:other:call", label: "其他模型 · 按次" },
    { key: "video:other:second", label: "其他模型 · 按秒" },
];

function isExpressChannelModel(option: ModelPickerOptionMeta, displayName: string): boolean {
    if (option.card?.key === "express-official") return true;
    if (displayName.startsWith("超快特惠官渠") || displayName.startsWith("特快官渠")) return true;
    return /-express$/i.test(option.name);
}

function videoVersionRank(name: string, displayName: string): number {
    const series = videoVersionSeries(name, displayName);
    if (series === "2.5") return 0;
    if (series === "2.0") return 1;
    return 2;
}

function videoVersionSeries(name: string, displayName: string): "2.5" | "2.0" | "other" {
    const text = `${name} ${displayName}`;
    if (/(?:seedance|sd)[\s_-]*2[._-]5/i.test(text)) return "2.5";
    if (/(?:seedance|sd)[\s_-]*2[._-]0/i.test(text)) return "2.0";
    return "other";
}

function videoBillingKind(option: ModelPickerOptionMeta, displayName: string): "call" | "second" {
    if (option.billingUnit === "second") return "second";
    if (option.billingUnit === "call") return "call";
    if (/按秒|per[-_ ]?sec/i.test(`${option.name} ${displayName}`)) return "second";
    return "call";
}

function bareOptionName(value: string) {
    const idx = value.indexOf("::");
    return idx >= 0 ? value.slice(idx + 2) : value;
}

function pinnedVideoOrder(value: string): number {
    const idx = PINNED_TOP_VIDEO_MODELS.indexOf(bareOptionName(value));
    return idx >= 0 ? idx : PINNED_TOP_VIDEO_MODELS.length;
}

type MutableModelPickerItem = {
    value: string;
    label?: string;
    fullLabel: string;
    sortPrice: number | null;
    order: number;
};

type MutableModelPickerGroup = {
    key: string;
    label: string;
    items: MutableModelPickerItem[];
};

/** 分组标题里已经写了「特惠」，条目名再去掉重复的「特惠版」前缀。 */
function overrideItemLabel(displayName: string) {
    return displayName.replace(/^特惠版\s*/, "").trim() || displayName;
}

function appendGroupItem(
    groups: Map<string, MutableModelPickerGroup>,
    key: string,
    label: string,
    item: MutableModelPickerItem,
) {
    const existing = groups.get(key);
    if (existing) {
        if (!existing.items.some((entry) => entry.value === item.value)) {
            existing.items.push(item);
        }
        return;
    }
    groups.set(key, { key, label, items: [item] });
}

function comparablePrice(price: number | null | undefined): number {
    return typeof price === "number" && Number.isFinite(price) ? price : Number.POSITIVE_INFINITY;
}

/**
 * 把「分组 · 线路名」切成两半。没有分隔符、分隔符在开头或某一半为空时返回 null ——
 * 那种名字（如「Seedance 2.5 官渠」）本来就该整串显示。
 */
export function splitModelDisplayName(displayName: string) {
    const index = displayName.indexOf(DISPLAY_SEPARATOR);
    if (index <= 0) return null;
    const label = displayName.slice(0, index).trim();
    const rest = displayName.slice(index + DISPLAY_SEPARATOR.length).trim();
    return label && rest ? { label, rest } : null;
}

/**
 * 视频模式（sortVideoItems: true）：
 *   严格按「Seedance 2.5 按次 → 2.5 按秒 → 2.0 按次 → 2.0 按秒 → 其他按次 → 其他按秒」分组，
 *   组内严格按估算单价从低到高排序（同价时按主力模型偏好与原始顺序稳定兜底）。
 *
 * 其他模式（图片 / 对话等）：
 *   沿用「variant_group 卡片 → 动态特惠归组 → 展示名前缀 → 自身」分组规则。
 */
export function groupModelOptions(
    options: ModelPickerOptionMeta[],
    config?: { sortVideoItems?: boolean },
): ModelPickerGroup[] {
    if (config?.sortVideoItems) {
        const videoBuckets = new Map<VideoGroupKey, MutableModelPickerItem[]>();
        for (const spec of VIDEO_GROUP_ORDER) {
            videoBuckets.set(spec.key, []);
        }
        options.forEach((option, order) => {
            const displayName = option.variantDisplayName ?? option.card?.displayName ?? option.name;
            const express = isExpressChannelModel(option, displayName);
            const series = videoVersionSeries(option.name, displayName);
            const billing = videoBillingKind(option, displayName);
            const key: VideoGroupKey = express ? "video:express" : `video:${series}:${billing}`;
            const list = videoBuckets.get(key)!;
            if (list.some((entry) => entry.value === option.value)) return;
            const label = express ? (splitModelDisplayName(displayName)?.rest ?? displayName) : displayName;
            list.push({
                value: option.value,
                label,
                fullLabel: `${option.name} ${displayName}`,
                sortPrice: option.sortPrice ?? null,
                order,
            });
        });

        const result: ModelPickerGroup[] = [];
        for (const spec of VIDEO_GROUP_ORDER) {
            const list = videoBuckets.get(spec.key);
            if (!list || list.length === 0) continue;
            list.sort((a, b) => {
                if (spec.key === "video:express") {
                    const verDiff = videoVersionRank(bareOptionName(a.value), a.fullLabel) - videoVersionRank(bareOptionName(b.value), b.fullLabel);
                    if (verDiff !== 0) return verDiff;
                }
                const priceDiff = comparablePrice(a.sortPrice) - comparablePrice(b.sortPrice);
                if (Number.isFinite(priceDiff) && priceDiff !== 0) return priceDiff;
                const pinnedDiff = pinnedVideoOrder(a.value) - pinnedVideoOrder(b.value);
                if (pinnedDiff !== 0) return pinnedDiff;
                return a.order - b.order;
            });
            result.push({
                key: spec.key,
                label: spec.label,
                header: true,
                items: list.map(({ value, label }) => ({ value, label })),
            });
        }
        return result;
    }

    const groups = new Map<string, MutableModelPickerGroup>();

    options.forEach((option, order) => {
        const sortPrice = option.sortPrice ?? null;
        const displayName = option.variantDisplayName ?? option.card?.displayName ?? option.name;
        if (PINNED_TOP_VIDEO_MODELS.includes(option.name)) {
            appendGroupItem(groups, PROMO_GROUP_KEY, PROMO_GROUP_LABEL, {
                value: option.value,
                label: displayName,
                fullLabel: displayName,
                sortPrice,
                order,
            });
            return;
        }
        const isExplicitVariantGroup = Boolean(
            option.card && (option.card.variantCount > 1 || option.card.key !== option.name)
        );
        if (isExplicitVariantGroup && option.card) {
            const cardLabel = option.card.displayName.trim() || option.card.displayName;
            const isPromoCard = cardLabel === PROMO_GROUP_LABEL;
            const key = isPromoCard ? PROMO_GROUP_KEY : `card:${option.card.key}`;
            const rawLabel = option.variantDisplayName ?? option.card.displayName ?? option.name;
            const label = option.card.displayName.includes("特惠")
                ? overrideItemLabel(rawLabel)
                : rawLabel;
            appendGroupItem(groups, key, isPromoCard ? PROMO_GROUP_LABEL : option.card.displayName, {
                value: option.value,
                label,
                fullLabel: rawLabel,
                sortPrice,
                order,
            });
            return;
        }

        if (DYNAMIC_PROMO_PATTERN.test(option.name) && displayName.includes("特惠")) {
            const label = overrideItemLabel(displayName);
            appendGroupItem(groups, PROMO_GROUP_KEY, PROMO_GROUP_LABEL, {
                value: option.value,
                label,
                fullLabel: displayName,
                sortPrice,
                order,
            });
            return;
        }

        // 单线路卡片的卡片名和线路名是同一串字，去看展示名里有没有「分组 · 线路名」的写法。
        const split = option.card && option.card.variantCount <= 1 ? splitModelDisplayName(option.card.displayName) : null;
        const groupLabel = split ? split.label : option.card?.displayName || option.name;
        const isPromoGroup = groupLabel.trim() === PROMO_GROUP_LABEL;
        // 前缀分组单独加前缀，避免和同名的 variant_group 卡片撞车；「特惠优选」统一并入置顶分组。
        const key = isPromoGroup
            ? PROMO_GROUP_KEY
            : split
              ? `prefix:${split.label}`
              : option.card?.key || option.name;
        appendGroupItem(groups, key, isPromoGroup ? PROMO_GROUP_LABEL : groupLabel, {
            value: option.value,
            label: split ? split.rest : (option.variantDisplayName ?? undefined),
            fullLabel: displayName,
            sortPrice,
            order,
        });
    });

    const ordered = Array.from(groups.values());
    const promoIndex = ordered.findIndex((group) => group.key === PROMO_GROUP_KEY || group.label === PROMO_GROUP_LABEL);
    if (promoIndex > 0) {
        const [promoGroup] = ordered.splice(promoIndex, 1);
        ordered.unshift(promoGroup);
    }

    for (const group of ordered) {
        if (group.key === PROMO_GROUP_KEY) {
            group.items.sort((a, b) => {
                const pinnedDiff = pinnedVideoOrder(a.value) - pinnedVideoOrder(b.value);
                if (pinnedDiff !== 0) return pinnedDiff;
                return a.order - b.order;
            });
        }
    }

    return ordered.map((group) => {
        const items = group.items.map(({ value, label }) => ({ value, label }));
        const [first] = items;
        // 单条目时，标题写的就是它自己的名字，加标题只是多占一行。
        const header = items.length > 1 || (first.label !== undefined && first.label !== group.label);
        return { key: group.key, label: group.label, items, header };
    });
}
