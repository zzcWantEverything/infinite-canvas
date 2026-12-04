import assert from "node:assert/strict";
import {
    BATCH_DROP_COL_GAP,
    BATCH_DROP_ROW_GAP,
    chooseBatchGridColumns,
    layoutBatchNodesGrid,
} from "../src/lib/canvas/canvas-batch-layout";

assert.equal(chooseBatchGridColumns(1), 1);
assert.equal(chooseBatchGridColumns(3), 3);
assert.equal(chooseBatchGridColumns(4), 4);
assert.equal(chooseBatchGridColumns(6), 3);
assert.equal(chooseBatchGridColumns(8), 4);
assert.equal(chooseBatchGridColumns(12), 5);

// Single item stays centered on anchor
const single = layoutBatchNodesGrid([{ id: "a", width: 220, height: 124 }], { x: 500, y: 300 });
assert.deepEqual(single[0].position, { x: 390, y: 238 });

// Mixed aspect-ratio batch (12 items -> 5 cols -> 3 rows): zero overlap + exact col/row gaps
const items = [
    { id: "1", width: 220, height: 124 }, // 16:9
    { id: "2", width: 220, height: 220 }, // 1:1
    { id: "3", width: 220, height: 391 }, // 9:16 (tallest in row 0)
    { id: "4", width: 280, height: 120 }, // 21:9
    { id: "5", width: 220, height: 165 }, // 4:3
    { id: "6", width: 320, height: 110 }, // audio
    { id: "7", width: 220, height: 220 },
    { id: "8", width: 220, height: 124 },
    { id: "9", width: 220, height: 300 },
    { id: "10", width: 220, height: 124 },
    { id: "11", width: 220, height: 220 },
    { id: "12", width: 220, height: 220 },
];

const placed = layoutBatchNodesGrid(items, { x: 400, y: 200 }, { align: "top-left" });
assert.equal(placed.length, 12);

// Row 0 top-aligned at y=200, exact horizontal gaps
assert.equal(placed[0].position.x, 400);
assert.equal(placed[0].position.y, 200);
assert.equal(placed[1].position.x, 400 + 220 + BATCH_DROP_COL_GAP);
assert.equal(placed[4].position.y, 200);

// Row 1 starts below tallest item in row 0 (391) + BATCH_DROP_ROW_GAP (56)
assert.equal(placed[5].position.x, 400);
assert.equal(placed[5].position.y, 200 + 391 + BATCH_DROP_ROW_GAP);

// Row 2 starts below tallest item in row 1 (300) + BATCH_DROP_ROW_GAP (56)
assert.equal(placed[10].position.y, 200 + 391 + BATCH_DROP_ROW_GAP + 300 + BATCH_DROP_ROW_GAP);

// Assert strictly NO pair of placed nodes overlaps (even including 28px top title bar!)
for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const aTop = a.position.y - 28;
        const bTop = b.position.y - 28;
        const overlapsX = a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x;
        const overlapsY = aTop < b.position.y + b.height && a.position.y + a.height > bTop;
        assert.equal(overlapsX && overlapsY, false, `Nodes ${a.id} and ${b.id} overlap!`);
    }
}

console.log("ALL_BATCH_LAYOUT_TESTS_PASSED");
