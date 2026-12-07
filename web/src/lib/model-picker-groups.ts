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
const DAILY_PROMO_GROUP_LABEL = "今日特惠";
// 置顶视频模型统一归入「特惠优选」并按列表顺序固定排在最顶部。
const PINNED_TOP_VIDEO_MODELS = [
    "seedance-2.5-flash",
    "sd-2.5-flash-720-fixed",
    "seedance-2.5-lite",
    "seedance_v2.5",
    "seedance-2.5-full",
    "seedance_v2.5_full",
];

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

function videoItemBucket(text: string): number {
    if (text.includes("全模态旗舰")) return 0;
    if (/(?:seedance|sd)\s*2\.5/i.test(text)) return 1;
    if (/(?:seedance|sd)\s*2\.0/i.test(text)) return 2;
    return 3;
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
 * 按「variant_group 卡片 → 动态特惠归组 → 展示名前缀 → 自身」的优先级把下拉项归组。
 * 「特惠优选」统一合并并固定置顶；视频列表按「全模态旗舰 → 2.5 按价格升序 → 2.0 按价格升序 → 其他按价格升序」排序。
 */
export function groupModelOptions(
    options: ModelPickerOptionMeta[],
    config?: { sortVideoItems?: boolean },
): ModelPickerGroup[] {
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

    if (config?.sortVideoItems) {
        const dailyPromoIndex = ordered.findIndex((group) => group.label.trim() === DAILY_PROMO_GROUP_LABEL);
        const targetIndex = ordered[0]?.key === PROMO_GROUP_KEY || ordered[0]?.label === PROMO_GROUP_LABEL ? 1 : 0;
        if (dailyPromoIndex > targetIndex) {
            const [dailyGroup] = ordered.splice(dailyPromoIndex, 1);
            ordered.splice(targetIndex, 0, dailyGroup);
        }

        for (const group of ordered) {
            group.items.sort((a, b) => {
                const pinnedDiff = pinnedVideoOrder(a.value) - pinnedVideoOrder(b.value);
                if (pinnedDiff !== 0) return pinnedDiff;
                const bucketDiff = videoItemBucket(a.fullLabel) - videoItemBucket(b.fullLabel);
                if (bucketDiff !== 0) return bucketDiff;
                const priceDiff = comparablePrice(a.sortPrice) - comparablePrice(b.sortPrice);
                if (Number.isFinite(priceDiff) && priceDiff !== 0) return priceDiff;
                return a.order - b.order;
            });
        }
    } else {
        for (const group of ordered) {
            if (group.key === PROMO_GROUP_KEY) {
                group.items.sort((a, b) => {
                    const pinnedDiff = pinnedVideoOrder(a.value) - pinnedVideoOrder(b.value);
                    if (pinnedDiff !== 0) return pinnedDiff;
                    return a.order - b.order;
                });
            }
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
