import type { CanvasNodeData } from "@/types/canvas";

export type GroupBatchRenameSortMode = "row_major" | "col_major" | "canvas_order";

export type GroupBatchRenameRule = {
    prefix: string;
    suffix: string;
    startNumber: number;
    zeroPad: 0 | 2 | 3;
};

export const DEFAULT_GROUP_BATCH_RENAME_RULE: GroupBatchRenameRule = {
    prefix: "分镜",
    suffix: "",
    startNumber: 1,
    zeroPad: 0,
};

/**
 * 按视觉网格顺序排序组内成员节点：
 * - `row_major`：从上到下逐行、每行从左到右（最贴合画布分镜排布，默认）
 * - `col_major`：从左到右逐列、每列从上到下
 * - `canvas_order`：保留当前节点数组顺序
 */
export function sortGroupMemberNodes(
    items: CanvasNodeData[],
    mode: GroupBatchRenameSortMode = "row_major",
): CanvasNodeData[] {
    if (mode === "canvas_order" || items.length <= 1) return [...items];

    if (mode === "row_major") {
        // 先按顶部 y 排序，再把纵坐标相近（差值不超过同行容差）的节点聚成一行，行内按 x 升序。
        const byY = [...items].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
        const rows: { anchorY: number; tolerance: number; nodes: CanvasNodeData[] }[] = [];
        for (const node of byY) {
            const nodeTolerance = Math.max(48, Math.min(180, Math.round((node.height || 160) * 0.45)));
            const lastRow = rows[rows.length - 1];
            if (lastRow && Math.abs(node.position.y - lastRow.anchorY) <= Math.max(lastRow.tolerance, nodeTolerance)) {
                lastRow.nodes.push(node);
            } else {
                rows.push({ anchorY: node.position.y, tolerance: nodeTolerance, nodes: [node] });
            }
        }
        return rows.flatMap((row) => row.nodes.sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y));
    }

    const byX = [...items].sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
    const cols: { anchorX: number; tolerance: number; nodes: CanvasNodeData[] }[] = [];
    for (const node of byX) {
        const nodeTolerance = Math.max(48, Math.min(180, Math.round((node.width || 160) * 0.45)));
        const lastCol = cols[cols.length - 1];
        if (lastCol && Math.abs(node.position.x - lastCol.anchorX) <= Math.max(lastCol.tolerance, nodeTolerance)) {
            lastCol.nodes.push(node);
        } else {
            cols.push({ anchorX: node.position.x, tolerance: nodeTolerance, nodes: [node] });
        }
    }
    return cols.flatMap((col) => col.nodes.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x));
}

/** 按规则生成第 index（0-based）个目标名称，例如 `分镜1` / `分镜01` / `第1镜`。 */
export function formatBatchRenameTitle(rule: GroupBatchRenameRule, index: number): string {
    const base = Number.isFinite(rule.startNumber) ? Math.floor(rule.startNumber) : 1;
    const seq = base + index;
    const seqText =
        rule.zeroPad > 0 && seq >= 0
            ? String(seq).padStart(rule.zeroPad, "0")
            : String(seq);
    return `${rule.prefix}${seqText}${rule.suffix}`.trim();
}

/**
 * 为勾选的成员节点按序生成 `nodeId -> nextTitle` 映射：
 * - 未勾选的节点不计入递增序号（保证勾选节点连续编号 1, 2, 3...）；
 * - 若用户在列表中手动改过某一行（`manualOverrides`），优先保留手动名称，但仍消耗对应序号槽位避免后序跳乱。
 */
export function buildBatchRenamePlan(
    orderedNodes: CanvasNodeData[],
    selectedIds: ReadonlySet<string>,
    rule: GroupBatchRenameRule,
    manualOverrides: Record<string, string> = {},
): Record<string, string> {
    const plan: Record<string, string> = {};
    let seqIndex = 0;
    for (const node of orderedNodes) {
        if (!selectedIds.has(node.id)) continue;
        const generated = formatBatchRenameTitle(rule, seqIndex);
        seqIndex += 1;
        const manual = manualOverrides[node.id];
        plan[node.id] = manual !== undefined ? manual : generated;
    }
    return plan;
}
