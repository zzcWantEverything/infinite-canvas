import type { Position } from "@/types/canvas";

/** 批量导入时同行相邻节点之间的水平缝隙（px）。 */
export const BATCH_DROP_COL_GAP = 32;
/** 批量导入时相邻两行之间的垂直缝隙（px）：为顶部 28px 节点标题栏留出清晰展示空间，不互相遮盖。 */
export const BATCH_DROP_ROW_GAP = 56;

/** 根据一次导入的数量选择合适的网格列数，保证在常见 16:9 视口内整齐展开。 */
export function chooseBatchGridColumns(count: number): number {
    if (count <= 1) return 1;
    if (count <= 4) return count;
    if (count <= 6) return 3;
    if (count <= 8) return 4;
    return 5;
}

export type BatchGridLayoutOptions = {
    colGap?: number;
    rowGap?: number;
    columns?: number;
    /**
     * - "first-centered"：让首个节点的中心落在 anchor（适合鼠标拖放，与单张拖放手感一致并向右下方整齐展开）
     * - "top-left"：以 anchor 作为整片网格的左上角起点（适合紧邻已有节点向右铺开）
     */
    align?: "first-centered" | "top-left";
};

/**
 * 按每个节点的真实宽高进行行优先网格排布：
 * - 同行顶对齐（标题栏落在同一条水平线上），水平间隔 `colGap`；
 * - 下一行从本行最高节点底边再往下留出 `rowGap`，彻底避免不同比例节点互相遮盖。
 */
export function layoutBatchNodesGrid<T extends { width: number; height: number }>(
    items: T[],
    anchor: Position,
    options?: BatchGridLayoutOptions,
): Array<T & { position: Position }> {
    if (!items.length) return [];

    const colGap = options?.colGap ?? BATCH_DROP_COL_GAP;
    const rowGap = options?.rowGap ?? BATCH_DROP_ROW_GAP;
    const columns = Math.max(1, options?.columns ?? chooseBatchGridColumns(items.length));
    const align = options?.align ?? "first-centered";

    const originX = align === "first-centered" ? anchor.x - items[0].width / 2 : anchor.x;
    const originY = align === "first-centered" ? anchor.y - items[0].height / 2 : anchor.y;

    const placed: Array<T & { position: Position }> = [];
    let rowTop = originY;

    for (let rowStart = 0; rowStart < items.length; rowStart += columns) {
        const rowItems = items.slice(rowStart, rowStart + columns);
        let cursorX = originX;
        let rowMaxHeight = 0;

        for (const item of rowItems) {
            placed.push({
                ...item,
                position: { x: Math.round(cursorX), y: Math.round(rowTop) },
            });
            cursorX += item.width + colGap;
            if (item.height > rowMaxHeight) rowMaxHeight = item.height;
        }

        rowTop += rowMaxHeight + rowGap;
    }

    return placed;
}
