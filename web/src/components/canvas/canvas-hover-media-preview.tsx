import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";

export type HoverMediaPreviewItem = {
    kind: "image" | "video";
    src: string;
    title?: string;
};

type Props = {
    item: HoverMediaPreviewItem | null;
    anchorRect: DOMRect | null;
    placement?: "side" | "above";
};

export function CanvasHoverMediaPreview({ item, anchorRect, placement = "side" }: Props) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const boxRef = useRef<HTMLDivElement>(null);
    const [boxSize, setBoxSize] = useState({ width: 260, height: 260 });

    const measure = () => {
        const el = boxRef.current;
        if (!el) return;
        const width = el.offsetWidth;
        const height = el.offsetHeight;
        if (width > 0 && height > 0) {
            setBoxSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
        }
    };

    useLayoutEffect(() => {
        if (!item?.src || !anchorRect) return;
        measure();
    }, [anchorRect, item?.kind, item?.src, placement]);

    if (!item?.src || !anchorRect || typeof document === "undefined") return null;

    const gap = 10;
    const margin = 12;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let availableWidth: number;
    let availableHeight: number;
    let posStyle: CSSProperties;

    if (placement === "above") {
        const spaceAbove = anchorRect.top - gap - margin;
        const spaceBelow = viewportHeight - anchorRect.bottom - gap - margin;
        const showBelow = spaceAbove < Math.min(boxSize.height, 260) && spaceBelow > spaceAbove;
        availableWidth = Math.min(320, viewportWidth - margin * 2);
        availableHeight = Math.min(380, Math.max(180, showBelow ? spaceBelow : spaceAbove));
        posStyle = {
            left: clamp(anchorRect.left + anchorRect.width / 2 - boxSize.width / 2, margin, Math.max(margin, viewportWidth - boxSize.width - margin)),
            ...(showBelow ? { top: Math.max(margin, anchorRect.bottom + gap) } : { bottom: Math.max(margin, viewportHeight - anchorRect.top + gap) }),
        };
    } else {
        const spaceRight = viewportWidth - anchorRect.right - gap - margin;
        const spaceLeft = anchorRect.left - gap - margin;
        const showOnLeft = spaceRight < 240 && spaceLeft > spaceRight;
        availableWidth = Math.min(340, Math.max(180, showOnLeft ? spaceLeft : spaceRight));
        availableHeight = Math.min(440, viewportHeight - margin * 2);
        posStyle = {
            ...(showOnLeft ? { right: Math.max(margin, viewportWidth - anchorRect.left + gap) } : { left: Math.max(margin, anchorRect.right + gap) }),
            top: clamp(anchorRect.top, margin, Math.max(margin, viewportHeight - boxSize.height - margin)),
        };
    }

    return createPortal(
        <div
            ref={boxRef}
            className="pointer-events-none fixed z-[1200] overflow-hidden rounded-2xl border shadow-[0_20px_50px_rgba(0,0,0,0.28)] backdrop-blur-md"
            style={{
                ...posStyle,
                background: theme.toolbar.panel,
                borderColor: theme.toolbar.border,
            }}
        >
            {item.kind === "image" ? (
                <img
                    src={item.src}
                    alt={item.title || ""}
                    onLoad={measure}
                    className="block object-contain"
                    style={{ maxWidth: availableWidth, maxHeight: availableHeight }}
                />
            ) : (
                <video
                    src={item.src}
                    muted
                    playsInline
                    autoPlay
                    loop
                    preload="metadata"
                    onLoadedMetadata={measure}
                    className="block bg-black object-contain"
                    style={{ maxWidth: availableWidth, maxHeight: availableHeight }}
                />
            )}
        </div>,
        document.body,
    );
}

function clamp(value: number, min: number, max: number) {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
}
