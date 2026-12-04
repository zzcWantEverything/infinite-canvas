import assert from "node:assert/strict";
import {
    analyzePromptAutoMentions,
    applyAutoMentionReplacements,
    normalizeCanvasAssetName,
} from "../src/lib/canvas/canvas-prompt-auto-mention";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

function makeNode(id: string, type: CanvasNodeType, title: string, content = "https://example.com/a"): CanvasNodeData {
    return {
        id,
        type,
        title,
        position: { x: 0, y: 0 },
        size: { width: 200, height: 200 },
        metadata: { content },
    };
}

assert.equal(normalizeCanvasAssetName("李时珍.png"), "李时珍");
assert.equal(normalizeCanvasAssetName("  背景音乐.MP3 "), "背景音乐");
assert.equal(normalizeCanvasAssetName("角色.v2.jpg"), "角色.v2");

const current = makeNode("vid-target", CanvasNodeType.Video, "生成视频", "");
const nodes: CanvasNodeData[] = [
    current,
    makeNode("img-1", CanvasNodeType.Image, "李时珍.png"),
    makeNode("img-2", CanvasNodeType.Image, "李时珍三视图.jpg"),
    makeNode("img-3", CanvasNodeType.Image, "原始森林.webp"),
    makeNode("aud-1", CanvasNodeType.Audio, "森林音效.mp3"),
    makeNode("img-dup-1", CanvasNodeType.Image, "棕熊.png"),
    makeNode("vid-dup-2", CanvasNodeType.Video, "棕熊.mp4"),
];

// 1. Longest-first Chinese without spaces + duplicate detection + unmatched + email skip + config token skip
const prompt = "镜头推进，@李时珍三视图和@李时珍在@原始森林中遇到@棕熊，伴随@森林音效和@缺失角色；联系 a@棕熊.com @[node:img-1]";
const analysis = analyzePromptAutoMentions(prompt, current.id, nodes, [nodes[3]]);

assert.equal(analysis.hasActionable, true);
assert.deepEqual(
    analysis.uniqueGroups.map((g) => [g.displayName, g.candidates[0].nodeId, g.candidates[0].alreadyConnected]),
    [
        ["李时珍三视图", "img-2", false],
        ["李时珍", "img-1", false],
        ["原始森林", "img-3", true],
        ["森林音效", "aud-1", false],
    ],
);
assert.equal(analysis.duplicateGroups.length, 1);
assert.equal(analysis.duplicateGroups[0].displayName, "棕熊");
assert.deepEqual(
    analysis.duplicateGroups[0].candidates.map((c) => c.nodeId),
    ["img-dup-1", "vid-dup-2"],
);
assert.deepEqual(analysis.unmatchedNames, ["缺失角色"]);

// 2. Explicit with-extension mention disambiguates duplicate
const disambig = analyzePromptAutoMentions("画面出现@棕熊.mp4", current.id, nodes, []);
assert.equal(disambig.duplicateGroups.length, 0);
assert.equal(disambig.uniqueGroups.length, 1);
assert.equal(disambig.uniqueGroups[0].candidates[0].nodeId, "vid-dup-2");

// 3. Replacement with digit-boundary spacing and config token preservation
const replaced = applyAutoMentionReplacements(
    "镜头：@李时珍001在@原始森林遇到@棕熊，配乐@森林音效 @[node:img-1]",
    analyzePromptAutoMentions("镜头：@李时珍001在@原始森林遇到@棕熊，配乐@森林音效 @[node:img-1]", current.id, nodes, []).spans,
    { 棕熊: "vid-dup-2" },
    new Map([
        ["img-1", "图片1"],
        ["img-3", "图片2"],
        ["vid-dup-2", "视频 1"],
        ["aud-1", "音频 1"],
    ]),
);
assert.equal(replaced, "镜头：图片1 001在图片2遇到视频 1，配乐音频 1 @[node:img-1]");

console.log("ALL_AUTO_MENTION_TESTS_PASSED");
