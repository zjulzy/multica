import { describe, expect, it } from "vitest";
import { parseP4Diff } from "./p4-diff-lines";
import { alignP4Diff, changedCharacterRanges } from "./p4-side-by-side";

describe("side-by-side P4 diff", () => {
  it("pairs changed lines and pads the shorter side without losing source positions", () => {
    const rows = alignP4Diff(parseP4Diff("--- old\n+++ new\n@@ -4,3 +4,4 @@\n same\n-old one\n-old two\n+new one\n+new two\n+new three\n tail"));
    expect(rows.map((row) => [row.left?.line.text ?? null, row.right?.line.text ?? null])).toEqual([
      ["@@ -4,3 +4,4 @@", "@@ -4,3 +4,4 @@"], ["same", "same"],
      ["old one", "new one"], ["old two", "new two"], [null, "new three"], ["tail", "tail"],
    ]);
    expect(rows[2]?.left?.sourceIndex).toBe(2);
    expect(rows[2]?.right?.sourceIndex).toBe(4);
    expect(rows[4]?.right?.line.kind).toBe("add");
  });
  it("handles files containing only additions or deletions", () => {
    expect(alignP4Diff(parseP4Diff("--- /dev/null\n+++ file\n+one\n+two")).map((r) => [r.left?.line.text ?? null, r.right?.line.text ?? null])).toEqual([[null, "one"], [null, "two"]]);
    expect(alignP4Diff(parseP4Diff("--- file\n+++ /dev/null\n-one")).map((r) => [r.left?.line.text ?? null, r.right?.line.text ?? null])).toEqual([["one", null]]);
  });
  it("aligns a modified line with its counterpart after an unrelated deletion", () => {
    const rows = alignP4Diff(parseP4Diff("--- old\n+++ new\n@@ -1,2 +1 @@\n-removeObsolete();\n-return oldValue;\n+return newValue;"));
    expect(rows.slice(1).map((row) => [row.left?.line.text ?? null, row.right?.line.text ?? null])).toEqual([
      ["removeObsolete();", null], ["return oldValue;", "return newValue;"],
    ]);
  });
  it("identifies only the changed part of a paired line", () => {
    expect(changedCharacterRanges("move(oldValue);", "move(newValue);")).toEqual({ left: [5, 8], right: [5, 8] });
    expect(changedCharacterRanges("move();", "move(force);")).toEqual({ left: null, right: [5, 10] });
    expect(changedCharacterRanges("same", "same")).toEqual({ left: null, right: null });
  });
});
