import {
    forwardRef,
    useEffect,
    useImperativeHandle,
    useMemo,
    useRef,
    useState,
    type ClipboardEvent,
    type KeyboardEvent,
    type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { Button, Modal, Popover, Tooltip } from "antd";
import {
    AtSign,
    Copy,
    ImageIcon,
    Map as MapIcon,
    Maximize2,
    Package,
    Plus,
    Sparkles,
    TriangleAlert,
    User,
    X,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CopyMedia } from "@/components/copy/types";
import { isImeComposing } from "@/lib/keyboard-event";
import { cn } from "@/lib/utils";
import {
    splitPromptAssetTokens,
    type CopyAssetKind,
    type CopyAssetSection,
    type CopyItem,
    type CopyResolvedAsset,
    type ShotReferenceBinding,
} from "@/services/api/copy-video";
import type { ReferenceImage } from "@/types/image";

const kindMeta: Record<
    CopyAssetKind,
    {
        icon: typeof User;
        labelKey: string;
        chipClass: string;
        badgeClass: string;
    }
> = {
    role: {
        icon: User,
        labelKey: "copyVideo.assetKindRole",
        chipClass: "border-amber-300/80 bg-amber-50/90 text-amber-800 dark:border-amber-500/35 dark:bg-amber-950/55 dark:text-amber-200",
        badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    },
    scene: {
        icon: MapIcon,
        labelKey: "copyVideo.assetKindScene",
        chipClass: "border-sky-300/80 bg-sky-50/90 text-sky-800 dark:border-sky-500/35 dark:bg-sky-950/55 dark:text-sky-200",
        badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    },
    item: {
        icon: Package,
        labelKey: "copyVideo.assetKindItem",
        chipClass: "border-violet-300/80 bg-violet-50/90 text-violet-800 dark:border-violet-500/35 dark:bg-violet-950/55 dark:text-violet-200",
        badgeClass: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
    },
};

type AssetMentionChipProps = {
    name: string;
    prefix?: string;
    asset?: CopyResolvedAsset;
    media?: CopyMedia;
    running?: boolean;
    refIndex?: number;
    showSlot?: boolean;
    onRemove?: () => void;
    onGenerate?: () => void;
    onPreviewImage?: (url: string) => void;
};

/** `@资产名` 芯片：自带迷你缩略图，悬浮时弹出参考图大图预览，未生图时可一键生成。 */
export function AssetMentionChip({
    name,
    prefix = "@",
    asset,
    media,
    running,
    refIndex,
    showSlot = false,
    onRemove,
    onGenerate,
    onPreviewImage,
}: AssetMentionChipProps) {
    const { t } = useTranslation();
    const kind = asset?.kind ?? "item";
    const meta = kindMeta[kind];
    const Icon = meta.icon;

    const popoverContent = (
        <div className="w-60 space-y-2" onClick={(event) => event.stopPropagation()}>
            {media?.url ? (
                <div className="overflow-hidden rounded-lg border border-stone-200 bg-stone-100 dark:border-stone-700 dark:bg-stone-900">
                    <img
                        src={media.url}
                        alt={name}
                        className={cn("max-h-52 w-full object-contain", onPreviewImage ? "cursor-zoom-in" : "")}
                        onClick={() => onPreviewImage?.(media.url)}
                    />
                </div>
            ) : (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-stone-200 bg-stone-50 px-2.5 py-3 text-xs text-stone-500 dark:border-stone-700 dark:bg-stone-900/70 dark:text-stone-400">
                    <span>{t("copyVideo.noRefImageYet")}</span>
                    {onGenerate ? (
                        <Button size="small" type="primary" loading={running} icon={<Sparkles className="size-3" />} onClick={onGenerate}>
                            {t("copyVideo.genImage")}
                        </Button>
                    ) : null}
                </div>
            )}
            <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                    <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium", meta.badgeClass)}>
                        <Icon className="size-2.5" />
                        {t(meta.labelKey)}
                    </span>
                    <span className="truncate text-xs font-semibold text-stone-800 dark:text-stone-100">@{name}</span>
                    {refIndex ? (
                        <span className="ml-auto shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                            {t("copyVideo.refSlotLabel", { index: refIndex })}
                        </span>
                    ) : null}
                </div>
                {asset?.description ? <p className="line-clamp-3 text-[11px] leading-4 text-stone-500 dark:text-stone-400">{asset.description}</p> : null}
            </div>
        </div>
    );

    return (
        <Popover content={popoverContent} placement="top" mouseEnterDelay={0.08} destroyOnHidden>
            <span
                onClick={(event) => event.stopPropagation()}
                className={cn(
                    "mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 align-baseline text-[11px] leading-tight transition-colors",
                    meta.chipClass,
                    !media?.url ? "border-dashed opacity-80" : "",
                )}
            >
                {media?.url ? (
                    <img src={media.url} alt="" className="size-3.5 shrink-0 rounded-[3px] object-cover object-top" />
                ) : (
                    <Icon className="size-3 shrink-0 opacity-75" />
                )}
                <span className="max-w-[130px] truncate font-medium">
                    {prefix}
                    {name}
                </span>
                {showSlot && refIndex ? (
                    <span className="rounded bg-black/10 px-1 text-[9px] font-semibold tabular-nums dark:bg-white/15">图{refIndex}</span>
                ) : null}
                {onRemove ? (
                    <button
                        type="button"
                        onClick={(event) => {
                            event.stopPropagation();
                            onRemove();
                        }}
                        className="ml-0.5 rounded-full p-0.5 opacity-60 transition-opacity hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
                        title={t("copyVideo.unbindAsset")}
                    >
                        <X className="size-2.5" />
                    </button>
                ) : null}
            </span>
        </Popover>
    );
}

const SECTION_PRIORITY: Record<CopyAssetKind, number> = { role: 0, scene: 1, item: 2 };
const SVG_NS = "http://www.w3.org/2000/svg";

const KIND_SVG_ELEMENTS: Record<CopyAssetKind, Array<{ tag: "circle" | "path" | "polygon" | "line" | "polyline"; attrs: Record<string, string> }>> = {
    role: [
        { tag: "circle", attrs: { cx: "12", cy: "7", r: "4" } },
        { tag: "path", attrs: { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" } },
    ],
    scene: [
        { tag: "polygon", attrs: { points: "3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" } },
        { tag: "line", attrs: { x1: "9", x2: "9", y1: "3", y2: "18" } },
        { tag: "line", attrs: { x1: "15", x2: "15", y1: "6", y2: "21" } },
    ],
    item: [
        { tag: "path", attrs: { d: "M16.5 9.4 7.55 4.24" } },
        { tag: "path", attrs: { d: "M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" } },
        { tag: "polyline", attrs: { points: "3.29 7 12 12 20.71 7" } },
        { tag: "line", attrs: { x1: "12", x2: "12", y1: "22", y2: "12" } },
    ],
};

function createKindSvg(kind: CopyAssetKind): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "size-3 shrink-0 opacity-75");
    for (const shape of KIND_SVG_ELEMENTS[kind]) {
        const el = document.createElementNS(SVG_NS, shape.tag);
        for (const [k, v] of Object.entries(shape.attrs)) {
            el.setAttribute(k, v);
        }
        svg.appendChild(el);
    }
    return svg;
}

const CHIP_BASE_CLASS =
    "mx-0.5 inline-flex max-w-full cursor-pointer select-none items-center gap-1 rounded-md border px-1.5 py-0.5 align-baseline text-[11px] leading-tight transition-colors";
const SLOT_BADGE_CLASS = "rounded bg-black/10 px-1 text-[9px] font-semibold tabular-nums dark:bg-white/15";

function updateAssetChipElement(
    wrapper: HTMLElement,
    opts: { name: string; asset?: CopyResolvedAsset; mediaUrl?: string; refIndex?: number },
) {
    const kind = opts.asset?.kind ?? "item";
    const meta = kindMeta[kind];
    wrapper.contentEditable = "false";
    wrapper.dataset.assetMention = opts.name;
    wrapper.className = cn(CHIP_BASE_CLASS, meta.chipClass, !opts.mediaUrl ? "border-dashed opacity-80" : "");

    const expectedKey = `${kind}|${opts.mediaUrl || ""}|${opts.refIndex || ""}`;
    if (wrapper.dataset.chipRenderKey === expectedKey) return;
    wrapper.dataset.chipRenderKey = expectedKey;

    wrapper.textContent = "";
    if (opts.mediaUrl) {
        const img = document.createElement("img");
        img.src = opts.mediaUrl;
        img.alt = "";
        img.className = "size-3.5 shrink-0 rounded-[3px] object-cover object-top";
        wrapper.appendChild(img);
    } else {
        wrapper.appendChild(createKindSvg(kind));
    }

    const label = document.createElement("span");
    label.className = "max-w-[130px] truncate font-medium";
    label.textContent = `@${opts.name}`;
    wrapper.appendChild(label);

    if (opts.refIndex) {
        const badge = document.createElement("span");
        badge.className = SLOT_BADGE_CLASS;
        badge.textContent = `图${opts.refIndex}`;
        wrapper.appendChild(badge);
    }
}

function createAssetChipElement(opts: { name: string; asset?: CopyResolvedAsset; mediaUrl?: string; refIndex?: number }) {
    const wrapper = document.createElement("span");
    updateAssetChipElement(wrapper, opts);
    return wrapper;
}

const BLOCK_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "BLOCKQUOTE",
    "DD",
    "DIV",
    "DL",
    "DT",
    "FIGCAPTION",
    "FOOTER",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HR",
    "LI",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TR",
    "UL",
]);

function serializeNodes(nodes: NodeListOf<ChildNode>): string {
    let result = "";
    nodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            result += (node.textContent || "").replace(/\u200b/g, "");
            return;
        }
        if (!(node instanceof HTMLElement)) return;
        if (node.dataset.sentinel === "1") return;
        if (node.dataset.assetMention) {
            result += `@${node.dataset.assetMention}`;
            return;
        }
        if (node.tagName === "BR") {
            result += "\n";
            return;
        }
        const inner = serializeNodes(node.childNodes);
        result += inner;
        if (inner && BLOCK_TAGS.has(node.tagName) && !result.endsWith("\n")) {
            result += "\n";
        }
    });
    return result;
}

function ensureTrailingSentinel(editor: HTMLElement) {
    const existing = Array.from(editor.querySelectorAll<HTMLElement>("br[data-sentinel='1']"));
    const last = editor.lastChild;
    const endsWithSentinelAfterNewline =
        last instanceof HTMLElement &&
        last.dataset.sentinel === "1" &&
        last.previousSibling?.nodeType === Node.TEXT_NODE &&
        (last.previousSibling.textContent || "").endsWith("\n");
    const endsWithNewlineText = last?.nodeType === Node.TEXT_NODE && (last.textContent || "").endsWith("\n");
    const needsSentinel = endsWithSentinelAfterNewline || endsWithNewlineText;

    for (const br of existing) {
        if (!(endsWithSentinelAfterNewline && br === last)) {
            br.remove();
        }
    }
    if (endsWithNewlineText) {
        const br = document.createElement("br");
        br.dataset.sentinel = "1";
        editor.appendChild(br);
    } else if (!needsSentinel && editor.lastChild instanceof HTMLElement && editor.lastChild.dataset.sentinel === "1") {
        editor.lastChild.remove();
    }
}

function findChipSibling(node: Node | null, previous: boolean, includeSelf: boolean): HTMLElement | null {
    let current: Node | null = includeSelf ? node : previous ? node?.previousSibling ?? null : node?.nextSibling ?? null;
    while (current) {
        if (current.nodeType === Node.TEXT_NODE && (current.textContent || "").replace(/\u200b/g, "") === "") {
            current = previous ? current.previousSibling : current.nextSibling;
            continue;
        }
        if (current instanceof HTMLElement && current.dataset.sentinel === "1" && previous) {
            current = current.previousSibling;
            continue;
        }
        break;
    }
    return current instanceof HTMLElement && current.dataset.assetMention ? current : null;
}

function adjacentChipNode(range: Range, key: string): HTMLElement | null {
    if (!range.collapsed) return null;
    const container = range.startContainer;
    const offset = range.startOffset;
    const previous = key === "Backspace";
    if (container.nodeType === Node.TEXT_NODE) {
        const text = (container.textContent || "").replace(/\u200b/g, "");
        if ((previous && offset > 0) || (!previous && offset < text.length)) return null;
        return findChipSibling(container, previous, false);
    }
    const children = Array.from(container.childNodes);
    const candidate = previous ? children[offset - 1] : children[offset];
    if (!candidate) return null;
    return findChipSibling(candidate, previous, true);
}

function getCaretViewportRect(range: Range, editor: HTMLElement): DOMRect {
    const collapsed = range.cloneRange();
    collapsed.collapse(true);
    const rects = collapsed.getClientRects();
    if (rects.length > 0 && (rects[0].height > 0 || rects[0].width > 0 || rects[0].top > 0 || rects[0].left > 0)) {
        return rects[0];
    }
    const direct = collapsed.getBoundingClientRect();
    if (direct.height > 0 || direct.width > 0 || direct.top > 0 || direct.left > 0) {
        return direct;
    }
    return editor.getBoundingClientRect();
}

function placeCaretAtEnd(editor: HTMLElement) {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    if (editor.lastChild instanceof HTMLElement && editor.lastChild.dataset.sentinel === "1") {
        range.setStartBefore(editor.lastChild);
    } else {
        range.selectNodeContents(editor);
        range.collapse(false);
    }
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
}

type MentionMatch = {
    node: Text;
    start: number;
    end: number;
    query: string;
    rect: DOMRect;
};

type ShotPromptChipInputHandle = {
    insertAssetChip: (asset: CopyResolvedAsset) => void;
    insertAtTrigger: () => void;
    focus: () => void;
};

type ShotPromptChipInputProps = {
    value: string;
    placeholder?: string;
    autoFocus?: boolean;
    className?: string;
    orderedAssets: CopyResolvedAsset[];
    assetsByName: Map<string, CopyResolvedAsset>;
    itemImages: Record<string, CopyMedia>;
    itemStatus: Record<string, string>;
    slotByName: Map<string, number>;
    maxRefs?: number;
    onChange: (value: string) => void;
    onPreviewImage: (url: string) => void;
    onGenerateAsset: (section: CopyAssetSection, id: string) => void;
    onMentionOpenChange?: (open: boolean) => void;
};

const ShotPromptChipInput = forwardRef<ShotPromptChipInputHandle, ShotPromptChipInputProps>(function ShotPromptChipInput(
    {
        value,
        placeholder,
        autoFocus,
        className,
        orderedAssets,
        assetsByName,
        itemImages,
        itemStatus,
        slotByName,
        maxRefs,
        onChange,
        onPreviewImage,
        onGenerateAsset,
        onMentionOpenChange,
    },
    ref,
) {
    const { t } = useTranslation();
    const editorRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const activeItemRef = useRef<HTMLButtonElement | null>(null);
    const composingRef = useRef(false);
    const lastEmittedRef = useRef<string | null>(null);
    const lastRangeRef = useRef<Range | null>(null);
    const hoveredChipElRef = useRef<HTMLElement | null>(null);
    const hoverCloseTimerRef = useRef<number | null>(null);

    const [mention, setMention] = useState<MentionMatch | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);
    const [hoveredChip, setHoveredChip] = useState<{ name: string; rect: DOMRect } | null>(null);

    const assetNames = useMemo(() => Array.from(assetsByName.keys()), [assetsByName]);
    const mentionOpen = Boolean(mention);

    useEffect(() => {
        onMentionOpenChange?.(mentionOpen);
    }, [mentionOpen, onMentionOpenChange]);

    const clearHoverTimer = () => {
        if (hoverCloseTimerRef.current !== null) {
            window.clearTimeout(hoverCloseTimerRef.current);
            hoverCloseTimerRef.current = null;
        }
    };

    const scheduleCloseHover = () => {
        clearHoverTimer();
        hoverCloseTimerRef.current = window.setTimeout(() => {
            hoveredChipElRef.current = null;
            setHoveredChip(null);
        }, 140);
    };

    const closeHoverNow = () => {
        clearHoverTimer();
        hoveredChipElRef.current = null;
        setHoveredChip(null);
    };

    useEffect(() => () => clearHoverTimer(), []);

    const rebuildDom = (nextText: string) => {
        const editor = editorRef.current;
        if (!editor) return;
        closeHoverNow();
        editor.textContent = "";
        for (const token of splitPromptAssetTokens(nextText, assetNames)) {
            if (token.type === "text") {
                editor.appendChild(document.createTextNode(token.value));
            } else {
                const asset = assetsByName.get(token.name);
                editor.appendChild(
                    createAssetChipElement({
                        name: token.name,
                        asset,
                        mediaUrl: asset ? itemImages[asset.id]?.url : undefined,
                        refIndex: slotByName.get(token.name),
                    }),
                );
            }
        }
        ensureTrailingSentinel(editor);
        lastEmittedRef.current = nextText;
    };

    // 外部变更或初始加载时按 token 重建 DOM；正在输入时的自身回响跳过，避免光标跳动
    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        if (document.activeElement === editor && lastEmittedRef.current === value) return;
        rebuildDom(value);
    }, [value, assetNames]);

    // 资产缩略图或 图N 槽位变化时仅原地刷新已有芯片视觉，不破坏 DOM 结构与输入光标
    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        for (const chipEl of editor.querySelectorAll<HTMLElement>("[data-asset-mention]")) {
            const name = chipEl.dataset.assetMention || "";
            if (!name) continue;
            const asset = assetsByName.get(name);
            updateAssetChipElement(chipEl, {
                name,
                asset,
                mediaUrl: asset ? itemImages[asset.id]?.url : undefined,
                refIndex: slotByName.get(name),
            });
        }
    }, [assetsByName, itemImages, slotByName]);

    useEffect(() => {
        if (!autoFocus) return;
        const editor = editorRef.current;
        if (!editor) return;
        requestAnimationFrame(() => {
            editor.focus();
            placeCaretAtEnd(editor);
            const sel = window.getSelection();
            if (sel?.rangeCount) lastRangeRef.current = sel.getRangeAt(0).cloneRange();
        });
    }, [autoFocus]);

    const saveSelectionRange = () => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection?.rangeCount) return;
        const range = selection.getRangeAt(0);
        if (editor.contains(range.commonAncestorContainer)) {
            lastRangeRef.current = range.cloneRange();
        }
    };

    const closeMention = () => {
        setMention(null);
        setActiveIndex(0);
    };

    const syncFromEditor = () => {
        const editor = editorRef.current;
        if (!editor) return;
        ensureTrailingSentinel(editor);
        const serialized = serializeNodes(editor.childNodes);
        lastEmittedRef.current = serialized;
        onChange(serialized);
    };

    const detectMentionAtCaret = () => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection?.rangeCount || !selection.isCollapsed || !orderedAssets.length) {
            closeMention();
            return;
        }
        const range = selection.getRangeAt(0);
        if (!editor.contains(range.startContainer)) {
            closeMention();
            return;
        }
        let textNode: Text | null = null;
        let textOffset = 0;
        if (range.startContainer.nodeType === Node.TEXT_NODE) {
            textNode = range.startContainer as Text;
            textOffset = range.startOffset;
        } else if (range.startOffset > 0) {
            const prev = range.startContainer.childNodes[range.startOffset - 1];
            if (prev?.nodeType === Node.TEXT_NODE) {
                textNode = prev as Text;
                textOffset = prev.textContent?.length ?? 0;
            }
        }
        if (!textNode) {
            closeMention();
            return;
        }
        const prefix = textNode.data.slice(0, textOffset);
        const match = /@([^\s@\n]*)$/.exec(prefix);
        if (!match) {
            closeMention();
            return;
        }
        closeHoverNow();
        setMention({
            node: textNode,
            start: textOffset - match[0].length,
            end: textOffset,
            query: match[1] || "",
            rect: getCaretViewportRect(range, editor),
        });
        setActiveIndex(0);
    };

    const candidates = useMemo(() => {
        if (!mention) return [];
        const q = mention.query.trim().toLowerCase();
        if (!q) return orderedAssets;
        return orderedAssets.filter((item) => `${item.name} ${item.description}`.toLowerCase().includes(q));
    }, [mention, orderedAssets]);

    useEffect(() => {
        if (!mentionOpen || !candidates.length) return;
        activeItemRef.current?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, candidates.length, mentionOpen]);

    const applyMention = (asset: CopyResolvedAsset) => {
        const editor = editorRef.current;
        if (!editor || !mention) return;
        const range = document.createRange();
        try {
            range.setStart(mention.node, mention.start);
            range.setEnd(mention.node, mention.end);
            range.deleteContents();
        } catch {
            closeMention();
            return;
        }
        const chip = createAssetChipElement({
            name: asset.name,
            asset,
            mediaUrl: itemImages[asset.id]?.url,
            refIndex: slotByName.get(asset.name),
        });
        range.insertNode(chip);
        const afterRange = document.createRange();
        afterRange.setStartAfter(chip);
        afterRange.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(afterRange);
        lastRangeRef.current = afterRange.cloneRange();
        closeMention();
        editor.focus();
        syncFromEditor();
    };

    const restoreOrCreateCaretRange = (): Range | null => {
        const editor = editorRef.current;
        if (!editor) return null;
        editor.focus();
        const selection = window.getSelection();
        if (selection?.rangeCount) {
            const current = selection.getRangeAt(0);
            if (editor.contains(current.commonAncestorContainer)) return current;
        }
        if (lastRangeRef.current && editor.contains(lastRangeRef.current.commonAncestorContainer)) {
            selection?.removeAllRanges();
            selection?.addRange(lastRangeRef.current);
            return lastRangeRef.current;
        }
        placeCaretAtEnd(editor);
        return selection?.rangeCount ? selection.getRangeAt(0) : null;
    };

    const insertNodesAtRange = (nodes: Node[], range: Range) => {
        const editor = editorRef.current;
        if (!editor || !nodes.length) return;
        range.deleteContents();
        let lastInserted: Node = nodes[0];
        const frag = document.createDocumentFragment();
        for (const n of nodes) {
            lastInserted = n;
            frag.appendChild(n);
        }
        range.insertNode(frag);
        const after = document.createRange();
        after.setStartAfter(lastInserted);
        after.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(after);
        lastRangeRef.current = after.cloneRange();
    };

    useImperativeHandle(
        ref,
        () => ({
            focus: () => editorRef.current?.focus(),
            insertAssetChip: (asset: CopyResolvedAsset) => {
                const range = restoreOrCreateCaretRange();
                if (!range) return;
                const chip = createAssetChipElement({
                    name: asset.name,
                    asset,
                    mediaUrl: itemImages[asset.id]?.url,
                    refIndex: slotByName.get(asset.name),
                });
                insertNodesAtRange([chip], range);
                closeMention();
                syncFromEditor();
            },
            insertAtTrigger: () => {
                const editor = editorRef.current;
                const range = restoreOrCreateCaretRange();
                if (!editor || !range) return;
                let alreadyAt = false;
                if (range.collapsed && range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
                    const ch = (range.startContainer as Text).data[range.startOffset - 1];
                    if (ch === "@") alreadyAt = true;
                }
                if (!alreadyAt) {
                    const atNode = document.createTextNode("@");
                    insertNodesAtRange([atNode], range);
                    syncFromEditor();
                }
                detectMentionAtCaret();
            },
        }),
        [itemImages, slotByName, orderedAssets, onChange],
    );

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        event.stopPropagation();
        if (isImeComposing(event)) return;
        if (mention && candidates.length) {
            if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((idx) => (idx + 1) % candidates.length);
                return;
            }
            if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((idx) => (idx - 1 + candidates.length) % candidates.length);
                return;
            }
            if (event.key === "Enter" || event.key === "Tab") {
                event.preventDefault();
                applyMention(candidates[Math.min(activeIndex, candidates.length - 1)]);
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                closeMention();
                return;
            }
        } else if (mention && event.key === "Escape") {
            event.preventDefault();
            closeMention();
            return;
        }

        if (event.key === "Backspace" || event.key === "Delete") {
            const selection = window.getSelection();
            const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
            const targetChip = range ? adjacentChipNode(range, event.key) : null;
            if (targetChip) {
                event.preventDefault();
                const caretMarker = document.createTextNode("");
                targetChip.replaceWith(caretMarker);
                const nextRange = document.createRange();
                nextRange.setStart(caretMarker, 0);
                nextRange.collapse(true);
                selection?.removeAllRanges();
                selection?.addRange(nextRange);
                lastRangeRef.current = nextRange.cloneRange();
                closeHoverNow();
                syncFromEditor();
                return;
            }
        }

        if (event.key === "Enter") {
            event.preventDefault();
            const selection = window.getSelection();
            const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
            if (!range) return;
            const nl = document.createTextNode("\n");
            insertNodesAtRange([nl], range);
            closeMention();
            syncFromEditor();
        }
    };

    const handleCopyOrCut = (event: ClipboardEvent<HTMLDivElement>, isCut: boolean) => {
        const editor = editorRef.current;
        const selection = window.getSelection();
        if (!editor || !selection?.rangeCount || selection.isCollapsed) return;
        const range = selection.getRangeAt(0);
        if (!editor.contains(range.commonAncestorContainer)) return;
        const plain = serializeNodes(range.cloneContents().childNodes);
        event.preventDefault();
        event.clipboardData.setData("text/plain", plain);
        if (isCut) {
            range.deleteContents();
            saveSelectionRange();
            closeHoverNow();
            syncFromEditor();
        }
    };

    const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
        const plain = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
        event.preventDefault();
        if (!plain) return;
        const range = restoreOrCreateCaretRange();
        if (!range) return;
        const nodes: Node[] = [];
        for (const token of splitPromptAssetTokens(plain, assetNames)) {
            if (token.type === "text") {
                nodes.push(document.createTextNode(token.value));
            } else {
                const asset = assetsByName.get(token.name);
                nodes.push(
                    createAssetChipElement({
                        name: token.name,
                        asset,
                        mediaUrl: asset ? itemImages[asset.id]?.url : undefined,
                        refIndex: slotByName.get(token.name),
                    }),
                );
            }
        }
        insertNodesAtRange(nodes, range);
        closeMention();
        syncFromEditor();
    };

    const handleMouseOver = (event: MouseEvent<HTMLDivElement>) => {
        if (event.buttons !== 0 || mentionOpen) return;
        const chipEl = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-asset-mention]") : null;
        if (!chipEl) {
            if (hoveredChipElRef.current) scheduleCloseHover();
            return;
        }
        clearHoverTimer();
        if (chipEl === hoveredChipElRef.current) return;
        const name = chipEl.dataset.assetMention || "";
        if (!name) return;
        hoveredChipElRef.current = chipEl;
        setHoveredChip({ name, rect: chipEl.getBoundingClientRect() });
    };

    const menuWidth = 280;
    const maxMenuHeight = 256;
    const gap = 6;
    const menuPosition = mention
        ? (() => {
              const left = Math.max(8, Math.min(mention.rect.left, window.innerWidth - menuWidth - 8));
              const spaceBelow = window.innerHeight - mention.rect.bottom - gap;
              const showAbove = spaceBelow < Math.min(maxMenuHeight, 180) && mention.rect.top - gap > spaceBelow;
              return showAbove
                  ? { left, bottom: Math.max(8, window.innerHeight - mention.rect.top + gap) }
                  : { left, top: Math.min(window.innerHeight - 60, mention.rect.bottom + gap) };
          })()
        : null;

    const hoveredAsset = hoveredChip ? assetsByName.get(hoveredChip.name) : undefined;
    const hoveredMeta = kindMeta[hoveredAsset?.kind ?? "item"];
    const HoveredIcon = hoveredMeta.icon;
    const hoveredMedia = hoveredAsset ? itemImages[hoveredAsset.id] : undefined;
    const hoveredRefIndex = hoveredChip ? slotByName.get(hoveredChip.name) : undefined;
    const hoverCardPosition = hoveredChip
        ? (() => {
              const cardW = 248;
              const left = Math.max(8, Math.min(hoveredChip.rect.left, window.innerWidth - cardW - 8));
              const showBelow = hoveredChip.rect.top < 240;
              return showBelow
                  ? { left, top: Math.min(window.innerHeight - 20, hoveredChip.rect.bottom + 6) }
                  : { left, bottom: Math.max(8, window.innerHeight - hoveredChip.rect.top + 6) };
          })()
        : null;

    const showPlaceholder = !value.trim();

    return (
        <div className="relative w-full">
            {showPlaceholder && placeholder ? (
                <div className="pointer-events-none absolute left-3 top-2 pr-14 text-xs leading-relaxed text-stone-400 dark:text-stone-500">
                    {placeholder}
                </div>
            ) : null}
            <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                role="textbox"
                aria-multiline="true"
                onInput={() => {
                    saveSelectionRange();
                    closeHoverNow();
                    if (!composingRef.current) {
                        syncFromEditor();
                        detectMentionAtCaret();
                    }
                }}
                onCompositionStart={() => {
                    composingRef.current = true;
                }}
                onCompositionEnd={() => {
                    composingRef.current = false;
                    saveSelectionRange();
                    syncFromEditor();
                    detectMentionAtCaret();
                }}
                onKeyDown={handleKeyDown}
                onKeyUp={(event) => {
                    saveSelectionRange();
                    if (isImeComposing(event)) return;
                    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === "Tab" || event.key === "Escape") {
                        return;
                    }
                    if (mentionOpen) detectMentionAtCaret();
                }}
                onMouseUp={saveSelectionRange}
                onCopy={(event) => handleCopyOrCut(event, false)}
                onCut={(event) => handleCopyOrCut(event, true)}
                onPaste={handlePaste}
                onMouseOver={handleMouseOver}
                onMouseLeave={scheduleCloseHover}
                onScroll={closeHoverNow}
                onBlur={(event) => {
                    const nextTarget = event.relatedTarget;
                    if (menuRef.current && nextTarget instanceof Node && menuRef.current.contains(nextTarget)) {
                        return;
                    }
                    closeMention();
                    // 失焦时把用户手打完整的 @资产名 收口转成芯片
                    const editor = editorRef.current;
                    if (editor) {
                        const serialized = serializeNodes(editor.childNodes);
                        rebuildDom(serialized);
                    }
                }}
                className={cn("whitespace-pre-wrap break-words outline-none", className)}
            />

            {mention && menuPosition
                ? createPortal(
                      <div
                          ref={menuRef}
                          tabIndex={-1}
                          className="thin-scrollbar fixed z-[1300] max-h-64 w-[280px] overflow-y-auto rounded-xl border border-stone-200 bg-background p-1.5 shadow-xl dark:border-stone-700"
                          style={menuPosition}
                          onMouseDown={(event) => event.stopPropagation()}
                          onBlur={(event) => {
                              const nextTarget = event.relatedTarget;
                              if (
                                  nextTarget instanceof Node &&
                                  ((editorRef.current && editorRef.current.contains(nextTarget)) ||
                                      (menuRef.current && menuRef.current.contains(nextTarget)))
                              ) {
                                  return;
                              }
                              closeMention();
                              const editor = editorRef.current;
                              if (editor) {
                                  rebuildDom(serializeNodes(editor.childNodes));
                              }
                          }}
                      >
                          {candidates.length ? (
                              candidates.map((asset, index) => {
                                  const meta = kindMeta[asset.kind];
                                  const Icon = meta.icon;
                                  const media = itemImages[asset.id];
                                  const refIndex = slotByName.get(asset.name);
                                  const isActive = index === Math.min(activeIndex, candidates.length - 1);
                                  return (
                                      <button
                                          key={`${asset.section}-${asset.id}-${asset.name}`}
                                          ref={isActive ? activeItemRef : undefined}
                                          type="button"
                                          onMouseEnter={() => setActiveIndex(index)}
                                          onMouseDown={(event) => {
                                              event.preventDefault();
                                              event.stopPropagation();
                                          }}
                                          onClick={(event) => {
                                              event.preventDefault();
                                              event.stopPropagation();
                                              applyMention(asset);
                                          }}
                                          className={cn(
                                              "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition",
                                              isActive
                                                  ? "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"
                                                  : "text-stone-700 hover:bg-stone-100 dark:text-stone-200 dark:hover:bg-stone-800",
                                          )}
                                      >
                                          {media?.url ? (
                                              <img src={media.url} alt="" className="size-6 shrink-0 rounded object-cover object-top" />
                                          ) : (
                                              <span className="flex size-6 shrink-0 items-center justify-center rounded bg-stone-100 text-stone-400 dark:bg-stone-800">
                                                  <Icon className="size-3.5" />
                                              </span>
                                          )}
                                          <span className="min-w-0 flex-1 truncate font-medium">@{asset.name}</span>
                                          {refIndex ? (
                                              <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
                                                  图{refIndex}
                                              </span>
                                          ) : null}
                                          <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium", meta.badgeClass)}>
                                              {t(meta.labelKey)}
                                          </span>
                                      </button>
                                  );
                              })
                          ) : (
                              <div className="px-2 py-3 text-center text-xs text-stone-400 dark:text-stone-500">{t("copyVideo.mentionNoMatch")}</div>
                          )}
                      </div>,
                      document.body,
                  )
                : null}

            {hoveredChip && hoverCardPosition && !mentionOpen
                ? createPortal(
                      <div
                          className="fixed z-[1350] w-60 space-y-2 rounded-xl border border-stone-200 bg-background p-3 shadow-xl dark:border-stone-700"
                          style={hoverCardPosition}
                          onMouseEnter={clearHoverTimer}
                          onMouseLeave={scheduleCloseHover}
                          onMouseDown={(event) => event.stopPropagation()}
                      >
                          {hoveredMedia?.url ? (
                              <div className="overflow-hidden rounded-lg border border-stone-200 bg-stone-100 dark:border-stone-700 dark:bg-stone-900">
                                  <img
                                      src={hoveredMedia.url}
                                      alt={hoveredChip.name}
                                      className="max-h-52 w-full cursor-zoom-in object-contain"
                                      onClick={() => {
                                          closeHoverNow();
                                          onPreviewImage(hoveredMedia.url);
                                      }}
                                  />
                              </div>
                          ) : (
                              <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-stone-200 bg-stone-50 px-2.5 py-3 text-xs text-stone-500 dark:border-stone-700 dark:bg-stone-900/70 dark:text-stone-400">
                                  <span>{t("copyVideo.noRefImageYet")}</span>
                                  {hoveredAsset ? (
                                      <Button
                                          size="small"
                                          type="primary"
                                          loading={itemStatus[hoveredAsset.id] === "running"}
                                          icon={<Sparkles className="size-3" />}
                                          onClick={() => {
                                              closeHoverNow();
                                              onGenerateAsset(hoveredAsset.section, hoveredAsset.id);
                                          }}
                                      >
                                          {t("copyVideo.genImage")}
                                      </Button>
                                  ) : null}
                              </div>
                          )}
                          <div className="space-y-1">
                              <div className="flex items-center gap-1.5">
                                  <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium", hoveredMeta.badgeClass)}>
                                      <HoveredIcon className="size-2.5" />
                                      {t(hoveredMeta.labelKey)}
                                  </span>
                                  <span className="truncate text-xs font-semibold text-stone-800 dark:text-stone-100">@{hoveredChip.name}</span>
                                  {hoveredRefIndex ? (
                                      <span className="ml-auto shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                                          {t("copyVideo.refSlotLabel", { index: hoveredRefIndex })}
                                      </span>
                                  ) : null}
                              </div>
                              {hoveredMedia?.url && !hoveredRefIndex && maxRefs && maxRefs > 0 ? (
                                  <div className="text-[10px] text-amber-600 dark:text-amber-400">{t("copyVideo.refSlotExceeded")}</div>
                              ) : null}
                              {hoveredAsset?.description ? (
                                  <p className="line-clamp-3 text-[11px] leading-4 text-stone-500 dark:text-stone-400">{hoveredAsset.description}</p>
                              ) : null}
                          </div>
                      </div>,
                      document.body,
                  )
                : null}
        </div>
    );
});

type ShotPromptEditorProps = {
    value: string;
    placeholder?: string;
    modalTitle?: string;
    assets: CopyResolvedAsset[];
    allAssetsByName: Map<string, CopyResolvedAsset>;
    itemImages: Record<string, CopyMedia>;
    itemStatus: Record<string, string>;
    bindings: ShotReferenceBinding[];
    maxRefs?: number;
    copyTitle: string;
    onChange: (value: string) => void;
    onCopy: () => void;
    onPreviewImage: (url: string) => void;
    onGenerateAsset: (section: CopyAssetSection, id: string) => void;
};

/** 视频描述词编辑器：展示态与行内/弹窗编辑态统一使用实时 `@资产名 图N` 原子芯片，支持输入 `@` 自动补全、悬停预览参考图及放大编辑。 */
export function ShotPromptEditor({
    value,
    placeholder,
    modalTitle,
    assets,
    allAssetsByName,
    itemImages,
    itemStatus,
    bindings,
    maxRefs,
    copyTitle,
    onChange,
    onCopy,
    onPreviewImage,
    onGenerateAsset,
}: ShotPromptEditorProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [modalMentionOpen, setModalMentionOpen] = useState(false);
    const modalChipInputRef = useRef<ShotPromptChipInputHandle>(null);

    const orderedAssets = useMemo(() => {
        const list: CopyResolvedAsset[] = [];
        const seen = new Set<string>();
        for (const item of assets) {
            if (!item.name || seen.has(item.name)) continue;
            seen.add(item.name);
            list.push(item);
        }
        const rest = Array.from(allAssetsByName.values())
            .filter((item) => item.name && !seen.has(item.name))
            .sort((a, b) => SECTION_PRIORITY[a.kind] - SECTION_PRIORITY[b.kind]);
        return [...list, ...rest];
    }, [assets, allAssetsByName]);

    const mergedAssetsByName = useMemo(() => {
        const map = new Map(allAssetsByName);
        for (const item of assets) {
            if (item.name && !map.has(item.name)) map.set(item.name, item);
        }
        return map;
    }, [assets, allAssetsByName]);

    const slotByName = useMemo(() => {
        const map = new Map<string, number>();
        for (const binding of bindings) {
            if (binding.kind !== "storyboard" && !map.has(binding.name)) map.set(binding.name, binding.index);
        }
        return map;
    }, [bindings]);

    const refSummaryContent = (
        <div className="w-60 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2 font-medium text-stone-700 dark:text-stone-200">
                <span>{t("copyVideo.refOrderTitle")}</span>
                {maxRefs && maxRefs > 0 ? <span className="text-[10px] font-normal text-stone-400">上限 {maxRefs} 张</span> : null}
            </div>
            {bindings.map((binding) => (
                <div key={`${binding.index}-${binding.name}`} className="flex items-center gap-1.5 text-[11px] text-stone-600 dark:text-stone-300">
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums dark:bg-stone-800">
                        {t("copyVideo.refSlotLabel", { index: binding.index })}
                    </span>
                    <span className="truncate">{binding.kind === "storyboard" ? binding.name : `@${binding.name}`}</span>
                </div>
            ))}
        </div>
    );

    return (
        <>
            <div className="relative">
                <ShotPromptChipInput
                    value={value}
                    placeholder={placeholder}
                    orderedAssets={orderedAssets}
                    assetsByName={mergedAssetsByName}
                    itemImages={itemImages}
                    itemStatus={itemStatus}
                    slotByName={slotByName}
                    maxRefs={maxRefs}
                    onChange={onChange}
                    onPreviewImage={onPreviewImage}
                    onGenerateAsset={onGenerateAsset}
                    className="thin-scrollbar max-h-[260px] min-h-[96px] cursor-text overflow-y-auto rounded-md border border-stone-200 bg-background px-2.5 py-1.5 pr-14 text-[13px] leading-[1.6] text-stone-800 transition-colors hover:border-stone-400 focus:border-amber-500/70 dark:border-stone-700 dark:text-stone-200 dark:hover:border-stone-500 dark:focus:border-amber-500/70"
                />
                <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
                    <Tooltip title={t("copyVideo.expandEditor")}>
                        <button
                            type="button"
                            onMouseDown={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                            }}
                            onClick={(event) => {
                                event.stopPropagation();
                                setExpanded(true);
                            }}
                            className="cursor-pointer rounded bg-stone-100 p-1 text-stone-400 transition-colors hover:bg-stone-200 hover:text-stone-600 dark:bg-stone-800 dark:text-stone-500 dark:hover:bg-stone-700 dark:hover:text-stone-300"
                            aria-label={t("copyVideo.expandEditor")}
                        >
                            <Maximize2 className="size-3.5" />
                        </button>
                    </Tooltip>
                    <Tooltip title={copyTitle}>
                        <button
                            type="button"
                            onMouseDown={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                            }}
                            onClick={(event) => {
                                event.stopPropagation();
                                onCopy();
                            }}
                            className="cursor-pointer rounded bg-stone-100 p-1 text-stone-400 transition-colors hover:bg-stone-200 hover:text-stone-600 dark:bg-stone-800 dark:text-stone-500 dark:hover:bg-stone-700 dark:hover:text-stone-300"
                            aria-label={copyTitle}
                        >
                            <Copy className="size-3.5" />
                        </button>
                    </Tooltip>
                </div>
            </div>

            <Modal
                title={modalTitle || t("copyVideo.expandEditorTitle")}
                open={expanded}
                centered
                width={880}
                keyboard={!modalMentionOpen}
                destroyOnHidden
                footer={null}
                onCancel={() => {
                    setModalMentionOpen(false);
                    setExpanded(false);
                }}
            >
                <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                size="small"
                                icon={<AtSign className="size-3.5" />}
                                disabled={!orderedAssets.length}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => modalChipInputRef.current?.insertAtTrigger()}
                            >
                                {t("copyVideo.insertMentionAsset")}
                            </Button>
                            {bindings.length > 0 ? (
                                <Popover content={refSummaryContent} trigger="hover" placement="bottomLeft" destroyOnHidden>
                                    <span className="inline-flex cursor-help items-center gap-1 rounded-full border border-emerald-300/70 bg-emerald-50/80 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-300">
                                        <ImageIcon className="size-2.5" />
                                        {t("copyVideo.refHint", { n: bindings.length })}
                                        {maxRefs && maxRefs > 0 ? ` / 上限 ${maxRefs}` : ""}
                                    </span>
                                </Popover>
                            ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50/80 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-300">
                                    <TriangleAlert className="size-2.5" />
                                    {t("copyVideo.noRefImageWarn")}
                                </span>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                            <span className="text-xs tabular-nums text-stone-400 dark:text-stone-500">{value.length} 字</span>
                            <Button size="small" icon={<Copy className="size-3.5" />} onClick={onCopy}>
                                {copyTitle}
                            </Button>
                            <Button
                                size="small"
                                type="primary"
                                onClick={() => {
                                    setModalMentionOpen(false);
                                    setExpanded(false);
                                }}
                            >
                                {t("copyVideo.mentionDone")}
                            </Button>
                        </div>
                    </div>

                    {orderedAssets.length ? (
                        <div className="thin-scrollbar flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto rounded-xl border border-stone-200/70 bg-stone-50/60 p-2 dark:border-stone-800 dark:bg-stone-900/40">
                            {orderedAssets.map((asset) => {
                                const meta = kindMeta[asset.kind];
                                const Icon = meta.icon;
                                const media = itemImages[asset.id];
                                const refIndex = slotByName.get(asset.name);
                                return (
                                    <button
                                        key={`${asset.section}-${asset.id}-${asset.name}`}
                                        type="button"
                                        title={`点击在光标处插入 @${asset.name}`}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => modalChipInputRef.current?.insertAssetChip(asset)}
                                        className={cn(
                                            "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition hover:opacity-85",
                                            meta.chipClass,
                                            !media?.url ? "border-dashed opacity-80" : "",
                                        )}
                                    >
                                        {media?.url ? (
                                            <img src={media.url} alt="" className="size-3.5 shrink-0 rounded-[3px] object-cover object-top" />
                                        ) : (
                                            <Icon className="size-3 shrink-0 opacity-75" />
                                        )}
                                        <span className="max-w-[140px] truncate">@{asset.name}</span>
                                        {refIndex ? (
                                            <span className="rounded bg-black/10 px-1 text-[9px] font-semibold tabular-nums dark:bg-white/15">
                                                图{refIndex}
                                            </span>
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="rounded-xl border border-dashed border-stone-200 px-3 py-2 text-xs text-stone-400 dark:border-stone-800 dark:text-stone-500">
                            {t("copyVideo.mentionNoAssets")}
                        </div>
                    )}

                    <ShotPromptChipInput
                        ref={modalChipInputRef}
                        autoFocus
                        value={value}
                        placeholder={placeholder}
                        orderedAssets={orderedAssets}
                        assetsByName={mergedAssetsByName}
                        itemImages={itemImages}
                        itemStatus={itemStatus}
                        slotByName={slotByName}
                        maxRefs={maxRefs}
                        onChange={onChange}
                        onPreviewImage={onPreviewImage}
                        onGenerateAsset={onGenerateAsset}
                        onMentionOpenChange={setModalMentionOpen}
                        className="thin-scrollbar h-[52dvh] min-h-[340px] w-full cursor-text overflow-y-auto rounded-xl border border-stone-200 bg-background px-4 py-3 text-sm leading-relaxed text-stone-800 focus:border-amber-500/70 dark:border-stone-700 dark:text-stone-100 dark:focus:border-amber-500/70"
                    />
                    <div className="text-[11px] text-stone-400 dark:text-stone-500">{t("copyVideo.mentionAssetHint")}</div>
                </div>
            </Modal>
        </>
    );
}

type ShotAssetBarProps = {
    boundAssets: CopyResolvedAsset[];
    roles: CopyItem[];
    scenes: CopyItem[];
    items: CopyItem[];
    itemImages: Record<string, CopyMedia>;
    itemStatus: Record<string, string>;
    refs: ReferenceImage[];
    bindings: ShotReferenceBinding[];
    disabled: boolean;
    onBindAsset: (section: CopyAssetSection, name: string) => void;
    onUnbindAsset: (section: CopyAssetSection, name: string) => void;
    onGenerateAsset: (section: CopyAssetSection, id: string) => void;
    onPreviewImage: (url: string) => void;
};

/** 分镜信息条中的绑定资产栏：展示芯片 + 添加/解绑参考资产 + 实际上传参考图状态徽标。 */
export function ShotAssetBar({
    boundAssets,
    roles,
    scenes,
    items,
    itemImages,
    itemStatus,
    refs,
    bindings,
    disabled,
    onBindAsset,
    onUnbindAsset,
    onGenerateAsset,
    onPreviewImage,
}: ShotAssetBarProps) {
    const { t } = useTranslation();
    const [pickerOpen, setPickerOpen] = useState(false);

    const boundBySection = useMemo(() => {
        return {
            roles: new Set(boundAssets.filter((item) => item.section === "roles").map((item) => item.name)),
            scenes: new Set(boundAssets.filter((item) => item.section === "scenes").map((item) => item.name)),
            items: new Set(boundAssets.filter((item) => item.section === "items").map((item) => item.name)),
        };
    }, [boundAssets]);

    const slotById = useMemo(() => {
        const map = new Map<string, number>();
        for (const binding of bindings) {
            if (binding.id && !map.has(binding.id)) map.set(binding.id, binding.index);
        }
        return map;
    }, [bindings]);

    const groups: ReadonlyArray<{ section: CopyAssetSection; kind: CopyAssetKind; title: string; list: CopyItem[] }> = [
        { section: "roles", kind: "role", title: t("copyVideo.roles"), list: roles.filter((item) => !boundBySection.roles.has(item.name)) },
        { section: "scenes", kind: "scene", title: t("copyVideo.scenes"), list: scenes.filter((item) => !boundBySection.scenes.has(item.name)) },
        { section: "items", kind: "item", title: t("copyVideo.items"), list: items.filter((item) => !boundBySection.items.has(item.name)) },
    ];
    const hasUnbound = groups.some((group) => group.list.length > 0);

    const pickerContent = (
        <div className="max-h-64 w-56 space-y-2 overflow-y-auto">
            {hasUnbound ? (
                groups
                    .filter((group) => group.list.length > 0)
                    .map((group) => {
                        const Icon = kindMeta[group.kind].icon;
                        return (
                            <div key={group.section} className="space-y-1">
                                <div className="px-1 text-[10px] font-medium text-stone-400 dark:text-stone-500">{group.title}</div>
                                {group.list.map((item) => {
                                    const media = itemImages[item.id];
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => {
                                                onBindAsset(group.section, item.name);
                                                setPickerOpen(false);
                                            }}
                                            className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs text-stone-700 transition-colors hover:bg-stone-100 dark:text-stone-200 dark:hover:bg-stone-800"
                                        >
                                            {media?.url ? (
                                                <img src={media.url} alt="" className="size-5 shrink-0 rounded object-cover object-top" />
                                            ) : (
                                                <span className="flex size-5 shrink-0 items-center justify-center rounded bg-stone-100 text-stone-400 dark:bg-stone-800">
                                                    <Icon className="size-3" />
                                                </span>
                                            )}
                                            <span className="min-w-0 flex-1 truncate">{item.name}</span>
                                            {!media?.url ? <span className="shrink-0 text-[10px] text-stone-400">{t("copyVideo.noImage")}</span> : null}
                                        </button>
                                    );
                                })}
                            </div>
                        );
                    })
            ) : (
                <div className="py-2 text-center text-xs text-stone-400">{t("copyVideo.allAssetsBound")}</div>
            )}
        </div>
    );

    const refSummaryContent = (
        <div className="w-56 space-y-1.5 text-xs">
            <div className="font-medium text-stone-700 dark:text-stone-200">{t("copyVideo.refOrderTitle")}</div>
            {bindings.map((binding) => (
                <div key={`${binding.index}-${binding.name}`} className="flex items-center gap-1.5 text-[11px] text-stone-600 dark:text-stone-300">
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums dark:bg-stone-800">
                        {t("copyVideo.refSlotLabel", { index: binding.index })}
                    </span>
                    <span className="truncate">{binding.kind === "storyboard" ? binding.name : `@${binding.name}`}</span>
                </div>
            ))}
        </div>
    );

    return (
        <div className="flex flex-wrap items-center gap-1.5">
            {boundAssets.map((asset) => (
                <AssetMentionChip
                    key={asset.id}
                    name={asset.name}
                    prefix=""
                    asset={asset}
                    media={itemImages[asset.id]}
                    running={itemStatus[asset.id] === "running"}
                    refIndex={slotById.get(asset.id)}
                    onPreviewImage={onPreviewImage}
                    onGenerate={() => onGenerateAsset(asset.section, asset.id)}
                    onRemove={disabled ? undefined : () => onUnbindAsset(asset.section, asset.name)}
                />
            ))}
            {!disabled ? (
                <Popover content={pickerContent} trigger="click" placement="bottomLeft" open={pickerOpen} onOpenChange={setPickerOpen} destroyOnHidden>
                    <button
                        type="button"
                        className="inline-flex h-5 items-center gap-0.5 rounded-md border border-dashed border-stone-300 px-1.5 text-[11px] text-stone-500 transition-colors hover:border-stone-400 hover:text-stone-800 dark:border-stone-700 dark:text-stone-400 dark:hover:border-stone-500 dark:hover:text-stone-200"
                        title={t("copyVideo.bindAsset")}
                    >
                        <Plus className="size-3" />
                    </button>
                </Popover>
            ) : null}
            {refs.length > 0 ? (
                <Popover content={refSummaryContent} trigger="hover" placement="top" destroyOnHidden>
                    <span className="inline-flex cursor-help items-center gap-1 rounded-full border border-emerald-300/70 bg-emerald-50/80 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-300">
                        <ImageIcon className="size-2.5" />
                        {t("copyVideo.refHint", { n: refs.length })}
                    </span>
                </Popover>
            ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50/80 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-300">
                    <TriangleAlert className="size-2.5" />
                    {t("copyVideo.noRefImageWarn")}
                </span>
            )}
        </div>
    );
}
