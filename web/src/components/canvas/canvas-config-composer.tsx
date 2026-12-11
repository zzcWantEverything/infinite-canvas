import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { App, Button, Image } from "antd";
import { FileText, Group, Image as ImageIcon, Music2, Video, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { canvasThemes } from "@/lib/canvas-theme";
import { applyAutoMentionReplacements, type AutoMentionAnalysis } from "@/lib/canvas/canvas-prompt-auto-mention";
import {
    endsWithDisplayName,
    meaningfulAssetDisplayName,
    type CanvasResourceReference,
} from "@/lib/canvas/canvas-resource-references";
import { useThemeStore } from "@/stores/use-theme-store";
import type { NodeGenerationInput } from "./canvas-node-generation";
import { CanvasAutoMentionBar } from "./canvas-auto-mention-bar";
import { CanvasHoverMediaPreview, type HoverMediaPreviewItem } from "./canvas-hover-media-preview";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";
import type { CanvasNodeData } from "@/types/canvas";

type CanvasConfigComposerProps = {
    nodeId: string;
    nodes: CanvasNodeData[];
    value: string;
    inputs: NodeGenerationInput[];
    connectedNodes?: CanvasNodeData[];
    onChange: (value: string) => void;
    onClose: () => void;
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    onConnectReferences?: (toNodeId: string, fromNodeIds: string[]) => CanvasResourceReference[];
    onStartReferenceSelection?: (nodeId: string) => void;
};

type Token =
    | { type: "text"; value: string }
    | { type: "reference"; nodeId: string };

type MentionState = {
    query: string;
};

export const CONFIG_REFERENCE_PATTERN = /@\[node:([^\]]+)\]/g;

export function CanvasConfigComposer({ nodeId, nodes, value, inputs, connectedNodes = [], onChange, onClose, onDisconnectReference, onConnectReferences, onStartReferenceSelection }: CanvasConfigComposerProps) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const editorRef = useRef<HTMLDivElement>(null);
    const composingRef = useRef(false);
    const lastEmittedRef = useRef(value);
    const hoveredChipElRef = useRef<HTMLElement | null>(null);
    const [mention, setMention] = useState<MentionState | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);
    const [keyboardPreview, setKeyboardPreview] = useState(false);
    const [chipHover, setChipHover] = useState<{ item: HoverMediaPreviewItem; rect: DOMRect } | null>(null);
    const [imagePreview, setImagePreview] = useState<string | null>(null);

    const clearChipHover = () => {
        if (!hoveredChipElRef.current) return;
        hoveredChipElRef.current = null;
        setChipHover(null);
    };

    const openImagePreview = (url: string) => {
        hoveredChipElRef.current = null;
        setChipHover(null);
        setImagePreview(url);
    };
    const tokens = useMemo(() => parseComposerTokens(value), [value]);
    const referenceById = useMemo(() => new Map(inputs.map((input) => [input.nodeId, input])), [inputs]);
    const candidates = useMemo(() => {
        if (!mention) return [];
        const query = (mention.query || "").trim().toLowerCase();
        if (!query) return inputs;
        return inputs.filter((input) => `${resourceLabel(input, inputs)} ${input.title} ${input.type === "group" ? "" : input.text || ""}`.toLowerCase().includes(query));
    }, [inputs, mention]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        if (document.activeElement === editor && value === lastEmittedRef.current) return;
        clearChipHover();
        editor.textContent = "";
        let precedingText = "";
        tokens.forEach((token) => {
            if (token.type === "text") {
                editor.append(document.createTextNode(token.value));
                precedingText += token.value;
                return;
            }
            const input = referenceById.get(token.nodeId);
            if (input) {
                const label = resourceLabel(input, inputs);
                const displayName = meaningfulAssetDisplayName(input.title, label);
                const hasPrecedingTitle = Boolean(
                    (displayName && endsWithDisplayName(precedingText, displayName)) ||
                        (input.title && endsWithDisplayName(precedingText, input.title)),
                );
                editor.append(createReferenceChip(input, inputs, theme, openImagePreview, hasPrecedingTitle));
                precedingText = "";
            }
        });
        lastEmittedRef.current = value;
    }, [inputs, referenceById, theme, tokens, value]);

    const syncFromEditor = () => {
        const editor = editorRef.current;
        if (!editor) return;
        const next = serializeEditor(editor);
        lastEmittedRef.current = next;
        onChange(next);
        syncMention();
    };

    const handleConfirmAutoMentions = (
        analysis: AutoMentionAnalysis,
        selectedNodeIdByKey: Record<string, string>,
    ) => {
        const orderedNodeIds: string[] = [];
        for (const group of analysis.groups) {
            const targetId =
                selectedNodeIdByKey[group.mentionKey] ||
                (group.candidates.length === 1 ? group.candidates[0].nodeId : "");
            if (targetId && !orderedNodeIds.includes(targetId)) {
                orderedNodeIds.push(targetId);
            }
        }
        if (!orderedNodeIds.length) return;
        onConnectReferences?.(nodeId, orderedNodeIds);
        const replacementByNodeId = new Map(orderedNodeIds.map((id) => [id, `@[node:${id}]`]));
        const nextValue = applyAutoMentionReplacements(
            value,
            analysis.spans,
            selectedNodeIdByKey,
            replacementByNodeId,
        );
        onChange(nextValue);
        message.success(`已自动引用并连线 ${orderedNodeIds.length} 个画布素材`);
    };

    const syncMention = () => {
        const text = textBeforeCaret();
        const match = /@([^\s@]*)$/.exec(text);
        if (!match || !inputs.length) {
            closeMention();
            return;
        }
        clearChipHover();
        setMention({ query: match[1] || "" });
        setActiveIndex(0);
        setKeyboardPreview(false);
    };

    const closeMention = () => {
        setMention(null);
        setActiveIndex(0);
        setKeyboardPreview(false);
    };

    const insertReference = (input: NodeGenerationInput) => {
        const editor = editorRef.current;
        if (!editor) return;
        removeActiveMention();
        const beforeText = textBeforeCaret();
        const label = resourceLabel(input, inputs);
        const displayName = meaningfulAssetDisplayName(input.title, label);
        const alreadyHasTitle = Boolean(displayName && endsWithDisplayName(beforeText, displayName));
        const prefixText =
            displayName && !alreadyHasTitle
                ? `${displayName} `
                : alreadyHasTitle && beforeText && !/[\s\u00A0]$/.test(beforeText)
                  ? " "
                  : "";
        const chip = createReferenceChip(input, inputs, theme, openImagePreview, Boolean(displayName));
        const space = document.createTextNode(" ");
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (range) {
            range.insertNode(space);
            range.insertNode(chip);
            if (prefixText) range.insertNode(document.createTextNode(prefixText));
            range.setStartAfter(space);
            range.collapse(true);
            selection?.removeAllRanges();
            selection?.addRange(range);
        } else {
            if (prefixText) editor.append(document.createTextNode(prefixText));
            editor.append(chip, space);
            placeCaretAtEnd(editor);
        }
        closeMention();
        const next = serializeEditor(editor);
        lastEmittedRef.current = next;
        onChange(next);
    };

    const stopCanvasInteraction = (event: PointerEvent | MouseEvent) => event.stopPropagation();

    return (
        <div
            data-canvas-no-zoom
            className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={stopCanvasInteraction}
            onPointerDown={stopCanvasInteraction}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                    <div className="shrink-0 text-xs font-semibold">{t("canvas.composer.title")}</div>
                    <div className="truncate text-[11px] opacity-55">{t("canvas.composer.description")}</div>
                </div>
                <Button size="small" type="text" className="!h-7 !w-7 !min-w-7 !p-0" icon={<X className="size-3.5" />} onClick={onClose} />
            </div>
            <CanvasNodeReferenceBar nodeId={nodeId} nodes={nodes} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} onStartSelection={onStartReferenceSelection} />
            <div className="relative rounded-xl">
                {!value.trim() ? <div className="pointer-events-none absolute left-3 top-2 text-sm leading-7" style={{ color: theme.node.placeholder }}>{t("canvas.composer.placeholder")}</div> : null}
                <div
                    ref={editorRef}
                    contentEditable
                    suppressContentEditableWarning
                    className="thin-scrollbar min-h-28 max-h-72 w-full overflow-y-auto overscroll-contain whitespace-pre-wrap break-words px-3 py-2 text-sm leading-7 outline-none"
                    style={{ color: theme.node.text }}
                    onInput={() => {
                        clearChipHover();
                        if (!composingRef.current) syncFromEditor();
                    }}
                    onCompositionStart={() => {
                        composingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                        composingRef.current = false;
                        syncFromEditor();
                    }}
                    onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                        event.stopPropagation();
                        if (mention && candidates.length) {
                            if (event.key === "ArrowDown") {
                                event.preventDefault();
                                setKeyboardPreview(true);
                                setActiveIndex((index) => (index + 1) % candidates.length);
                                return;
                            }
                            if (event.key === "ArrowUp") {
                                event.preventDefault();
                                setKeyboardPreview(true);
                                setActiveIndex((index) => (index - 1 + candidates.length) % candidates.length);
                                return;
                            }
                            if (event.key === "Enter") {
                                event.preventDefault();
                                insertReference(candidates[Math.min(activeIndex, candidates.length - 1)]);
                                return;
                            }
                            if (event.key === "Escape") {
                                event.preventDefault();
                                closeMention();
                                return;
                            }
                        }
                        if ((event.key === "Backspace" || event.key === "Delete") && deleteAdjacentReference(event.key)) {
                            event.preventDefault();
                            clearChipHover();
                            requestAnimationFrame(syncFromEditor);
                            return;
                        }
                        requestAnimationFrame(syncMention);
                    }}
                    onMouseOver={(event: MouseEvent<HTMLDivElement>) => {
                        const chip = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-reference-node-id]") : null;
                        if (!chip) {
                            clearChipHover();
                            return;
                        }
                        if (chip === hoveredChipElRef.current) return;
                        const input = chip.dataset.referenceNodeId ? referenceById.get(chip.dataset.referenceNodeId) : undefined;
                        if (input?.type === "image" && input.image?.dataUrl) {
                            hoveredChipElRef.current = chip;
                            setChipHover({ item: { kind: "image", src: input.image.dataUrl, title: input.title }, rect: chip.getBoundingClientRect() });
                        } else if (input?.type === "video" && input.video?.url) {
                            hoveredChipElRef.current = chip;
                            setChipHover({ item: { kind: "video", src: input.video.url, title: input.title }, rect: chip.getBoundingClientRect() });
                        } else {
                            clearChipHover();
                        }
                    }}
                    onMouseLeave={clearChipHover}
                    onScroll={clearChipHover}
                    onBlur={() => window.setTimeout(closeMention, 120)}
                />
                {mention && candidates.length ? <MentionMenu inputs={candidates} allInputs={inputs} activeIndex={Math.min(activeIndex, candidates.length - 1)} keyboardPreview={keyboardPreview} theme={theme} onActiveIndexChange={setActiveIndex} onSelect={insertReference} /> : null}
            </div>
            <CanvasAutoMentionBar
                prompt={value}
                currentNodeId={nodeId}
                nodes={nodes}
                connectedNodes={connectedNodes}
                onConfirm={handleConfirmAutoMentions}
                compact
            />
            <CanvasHoverMediaPreview item={mention || imagePreview ? null : chipHover?.item ?? null} anchorRect={chipHover?.rect ?? null} placement="above" />
            {imagePreview ? <Image src={imagePreview} alt={t("canvas.composer.imagePreview")} style={{ display: "none" }} preview={{ visible: true, src: imagePreview, onVisibleChange: (visible) => !visible && setImagePreview(null) }} /> : null}
        </div>
    );

}

function MentionMenu({ inputs, allInputs, activeIndex, keyboardPreview, theme, onActiveIndexChange, onSelect }: { inputs: NodeGenerationInput[]; allInputs: NodeGenerationInput[]; activeIndex: number; keyboardPreview: boolean; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; onActiveIndexChange: (index: number) => void; onSelect: (input: NodeGenerationInput) => void }) {
    const selectedRef = useRef(false);
    const activeItemRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
    const [menuRect, setMenuRect] = useState<DOMRect | null>(null);

    useEffect(() => {
        activeItemRef.current?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, inputs]);

    useEffect(() => {
        setHoveredIndex(null);
    }, [inputs]);

    const previewIndex = hoveredIndex ?? (keyboardPreview ? activeIndex : null);
    const previewInput = previewIndex !== null ? inputs[previewIndex] : null;
    const previewItem: HoverMediaPreviewItem | null =
        previewInput?.type === "image" && previewInput.image?.dataUrl
            ? { kind: "image", src: previewInput.image.dataUrl, title: previewInput.title }
            : previewInput?.type === "video" && previewInput.video?.url
              ? { kind: "video", src: previewInput.video.url, title: previewInput.title }
              : null;

    useEffect(() => {
        if (previewIndex === null || !menuRef.current) return;
        setMenuRect(menuRef.current.getBoundingClientRect());
    }, [inputs, previewIndex]);

    const selectInput = (input: NodeGenerationInput) => {
        if (selectedRef.current) return;
        selectedRef.current = true;
        onSelect(input);
    };

    return (
        <>
            <div ref={menuRef} className="absolute left-2 top-[calc(100%+6px)] z-[90] max-h-56 w-64 overflow-y-auto rounded-xl border p-1 shadow-2xl" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }} onMouseLeave={() => setHoveredIndex(null)}>
                {inputs.map((input, index) => (
                    <button
                        key={input.nodeId}
                        ref={index === activeIndex ? activeItemRef : undefined}
                        type="button"
                        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition"
                        style={{ background: index === activeIndex ? theme.toolbar.activeBg : "transparent", color: index === activeIndex ? theme.toolbar.activeText : theme.node.text }}
                        onMouseEnter={() => {
                            setHoveredIndex(index);
                            onActiveIndexChange(index);
                            if (menuRef.current) setMenuRect(menuRef.current.getBoundingClientRect());
                        }}
                        onMouseDown={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            selectInput(input);
                        }}
                    >
                        <ResourcePreview input={input} />
                        <span className="min-w-0 flex-1">
                            <span className="block font-medium">{resourceLabel(input, allInputs)}</span>
                            <span className="block truncate opacity-65">{input.type === "group" ? i18n.t("canvas.node.nodeCount", { count: input.children.length }) : input.text || input.title}</span>
                        </span>
                    </button>
                ))}
            </div>
            <CanvasHoverMediaPreview item={previewItem} anchorRect={menuRect} placement="side" />
        </>
    );
}

function ResourcePreview({ input }: { input: NodeGenerationInput }) {
    if (input.type === "group") return <span className="grid size-9 shrink-0 place-items-center"><Group className="size-4" /></span>;
    if (input.type === "image" && input.image) return <img src={input.image.dataUrl} alt="" className="size-9 rounded-md object-cover" />;
    if (input.type === "video" && input.video) return <video src={input.video.url} className="size-9 rounded-md bg-black object-cover" muted preload="metadata" />;
    const Icon = input.type === "audio" ? Music2 : input.type === "video" ? Video : input.type === "image" ? ImageIcon : FileText;
    return (
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-black/10">
            <Icon className="size-4" />
        </span>
    );
}

function createReferenceChip(
    input: NodeGenerationInput,
    inputs: NodeGenerationInput[],
    theme: (typeof canvasThemes)[keyof typeof canvasThemes],
    onImagePreview: (url: string) => void,
    hasPrecedingTitle = false,
) {
    const wrapper = document.createElement("span");
    wrapper.contentEditable = "false";
    wrapper.dataset.referenceNodeId = input.nodeId;
    const label = resourceLabel(input, inputs);
    const displayName = meaningfulAssetDisplayName(input.title, label);
    const chipText =
        input.type === "text"
            ? input.text || displayName || label
            : hasPrecedingTitle
              ? label
              : displayName || label;
    wrapper.title = displayName ? `${displayName} (${label})` : input.type === "group" ? input.title : input.text || input.title || label;

    if (input.type === "image" && input.image) {
        const previewUrl = input.image.dataUrl;
        wrapper.className = "mx-0.5 inline-flex h-6 max-w-44 cursor-pointer select-none items-center gap-1 overflow-hidden rounded-md border pl-0.5 pr-1.5 text-[11px] font-medium leading-none align-middle";
        Object.assign(wrapper.style, chipStyle(theme));
        const image = document.createElement("img");
        image.src = previewUrl;
        image.alt = input.title;
        image.className = "size-5 shrink-0 rounded-[4px] object-cover";
        const text = document.createElement("span");
        text.className = "block truncate";
        text.textContent = chipText;
        wrapper.appendChild(image);
        wrapper.appendChild(text);
        wrapper.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            onImagePreview(previewUrl);
        });
    } else if (input.type === "video") {
        wrapper.className = `mx-0.5 inline-flex h-6 max-w-44 select-none items-center gap-1 overflow-hidden rounded-md border pl-0.5 pr-1.5 text-[11px] font-medium leading-none align-middle${input.video?.url ? " cursor-pointer" : ""}`;
        Object.assign(wrapper.style, chipStyle(theme));
        const thumb = document.createElement("span");
        thumb.className = "inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-black/85 text-white";
        if (input.video?.url) {
            const video = document.createElement("video");
            video.src = input.video.url;
            video.muted = true;
            video.playsInline = true;
            video.preload = "metadata";
            video.className = "size-full object-cover";
            thumb.appendChild(video);
        } else {
            thumb.appendChild(createVideoIconElement());
        }
        const text = document.createElement("span");
        text.className = "block truncate";
        text.textContent = chipText;
        wrapper.appendChild(thumb);
        wrapper.appendChild(text);
    } else {
        wrapper.className = "mx-0.5 inline-flex h-6 max-w-44 select-none items-center justify-center overflow-hidden rounded-md border px-1.5 text-[11px] font-medium leading-none align-middle";
        Object.assign(wrapper.style, chipStyle(theme));
        const text = document.createElement("span");
        text.className = "block truncate";
        text.textContent = chipText;
        wrapper.appendChild(text);
    }
    return wrapper;
}

function createVideoIconElement() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "size-3 opacity-85");
    const rect = document.createElementNS(svgNS, "rect");
    rect.setAttribute("x", "2");
    rect.setAttribute("y", "6");
    rect.setAttribute("width", "14");
    rect.setAttribute("height", "12");
    rect.setAttribute("rx", "2");
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5");
    svg.appendChild(rect);
    svg.appendChild(path);
    return svg;
}

// Elements whose boundaries must survive serialization as hard line breaks, so that
// pasted rich text ("<p>a</p><p>b</p>") keeps its paragraph structure instead of collapsing.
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

/** Appends a single line break unless {@link value} already ends with one. */
function appendLineBreak(value: string) {
    return value.endsWith("\n") ? value : `${value}\n`;
}

function serializeEditor(editor: HTMLElement) {
    return serializeNodes(editor.childNodes)
        .replace(/\uFEFF/g, "")
        .replace(/\n+$/, "");
}

function serializeNodes(nodes: NodeListOf<ChildNode>) {
    let result = "";
    nodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) result += node.textContent || "";
        if (!(node instanceof HTMLElement)) return;
        const nodeId = node.dataset.referenceNodeId;
        // Chips are atomic inline nodes: their placeholder text never introduces line breaks.
        if (nodeId) result += `@[node:${nodeId}]`;
        else if (node.tagName === "BR") result += "\n";
        else {
            const inner = serializeNodes(node.childNodes);
            result += inner;
            // Empty blocks (for example "<p></p>") are swallowed so runs of them do not stack blank lines.
            if (inner && BLOCK_TAGS.has(node.tagName)) result = appendLineBreak(result);
        }
    });
    return result;
}

function removeActiveMention() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    const text = textBeforeCaret();
    const match = /@([^\s@]*)$/.exec(text);
    if (!match) return;
    range.setStart(range.startContainer, Math.max(0, range.startOffset - (match[1] || "").length - 1));
    range.deleteContents();
}

function deleteAdjacentReference(key: string) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return false;
    const range = selection.getRangeAt(0);
    const target = adjacentReferenceNode(range, key);
    if (!target) return false;
    const nextCaretNode = document.createTextNode("");
    target.replaceWith(nextCaretNode);
    range.setStart(nextCaretNode, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
}

function adjacentReferenceNode(range: Range, key: string) {
    const container = range.startContainer;
    const offset = range.startOffset;
    const previous = key === "Backspace";
    if (container.nodeType === Node.TEXT_NODE) {
        const text = container.textContent || "";
        if ((previous && offset > 0) || (!previous && offset < text.length)) return null;
        return findReferenceSibling(container, previous);
    }
    const children = Array.from(container.childNodes);
    return findReferenceSibling(children[previous ? offset - 1 : offset] || container, previous, true);
}

function findReferenceSibling(node: Node, previous: boolean, includeSelf = false): HTMLElement | null {
    let current: Node | null = includeSelf ? node : previous ? node.previousSibling : node.nextSibling;
    while (current && current.nodeType === Node.TEXT_NODE && !(current.textContent || "").trim()) current = previous ? current.previousSibling : current.nextSibling;
    return current instanceof HTMLElement && current.dataset.referenceNodeId ? current : null;
}

function textBeforeCaret() {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return "";
    const range = selection.getRangeAt(0).cloneRange();
    const editor = closestEditor(range.startContainer);
    if (!editor) return "";
    range.setStart(editor, 0);
    return range.toString();
}

function closestEditor(node: Node) {
    const element = node instanceof Element ? node : node.parentElement;
    return element?.closest("[contenteditable='true']") || null;
}

function placeCaretAtEnd(element: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

function parseComposerTokens(value: string): Token[] {
    const tokens: Token[] = [];
    let lastIndex = 0;
    for (const match of value.matchAll(CONFIG_REFERENCE_PATTERN)) {
        if (match.index === undefined) continue;
        if (match.index > lastIndex) tokens.push({ type: "text", value: value.slice(lastIndex, match.index) });
        tokens.push({ type: "reference", nodeId: match[1] });
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < value.length) tokens.push({ type: "text", value: value.slice(lastIndex) });
    return tokens;
}

function resourceLabel(input: NodeGenerationInput, inputs: NodeGenerationInput[]) {
    const sameTypeInputs = inputs.filter((item) => item.type === input.type);
    const index = Math.max(0, sameTypeInputs.findIndex((item) => item.nodeId === input.nodeId));
    return i18n.t(`canvas.composer.resources.${input.type}`, { index: index + 1 });
}

function chipStyle(theme: (typeof canvasThemes)[keyof typeof canvasThemes]): CSSProperties {
    return { background: theme.toolbar.panel, borderColor: theme.node.stroke, color: theme.node.text };
}
