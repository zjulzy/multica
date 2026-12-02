import type { P4DiffLine } from "./p4-diff-lines";

export type IndexedDiffLine = { line: P4DiffLine; sourceIndex: number };
export type AlignedDiffRow = { left: IndexedDiffLine | null; right: IndexedDiffLine | null };

function lineGrams(item: IndexedDiffLine): Set<string> {
  const text = item.line.text.trim().replace(/\s+/g, " ").slice(0, 300);
  if (text.length < 2) return new Set([text]);
  const grams = new Set<string>();
  for (let i = 0; i < text.length - 1; i++) grams.add(text.slice(i, i + 2));
  return grams;
}

function alignChanges(removed: IndexedDiffLine[], added: IndexedDiffLine[]): AlignedDiffRow[] {
  if (!removed.length || !added.length || removed.length * added.length > 10_000 || (removed.length === 1 && added.length === 1)) {
    return Array.from({ length: Math.max(removed.length, added.length) }, (_, i) => ({ left: removed[i] ?? null, right: added[i] ?? null }));
  }
  const oldGrams = removed.map(lineGrams), newGrams = added.map(lineGrams);
  const scores = oldGrams.map((old) => newGrams.map((next) => {
    let common = 0;
    old.forEach((gram) => { if (next.has(gram)) common++; });
    const similarity = 2 * common / (old.size + next.size);
    return similarity >= 0.28 ? similarity : 0;
  }));
  const lengths = Array.from({ length: removed.length + 1 }, () => new Float64Array(added.length + 1));
  for (let i = 1; i <= removed.length; i++) for (let j = 1; j <= added.length; j++) {
    const score = scores[i - 1]![j - 1]!;
    lengths[i]![j] = Math.max(lengths[i - 1]![j]!, lengths[i]![j - 1]!, score ? lengths[i - 1]![j - 1]! + score : 0);
  }
  // When no meaningful match exists, keep a compact conventional diff view.
  if (lengths[removed.length]![added.length] === 0) return Array.from({ length: Math.max(removed.length, added.length) }, (_, i) => ({ left: removed[i] ?? null, right: added[i] ?? null }));
  const rows: AlignedDiffRow[] = [];
  let i = removed.length, j = added.length;
  while (i > 0 || j > 0) {
    const score = i && j ? scores[i - 1]![j - 1]! : 0;
    if (score && lengths[i]![j] === lengths[i - 1]![j - 1]! + score) rows.push({ left: removed[--i]!, right: added[--j]! });
    else if (i && (!j || lengths[i - 1]![j]! >= lengths[i]![j - 1]!)) rows.push({ left: removed[--i]!, right: null });
    else rows.push({ left: null, right: added[--j]! });
  }
  return rows.reverse();
}

/** Align each contiguous changed block without inventing file content. */
export function alignP4Diff(lines: P4DiffLine[]): AlignedDiffRow[] {
  const rows: AlignedDiffRow[] = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index]!;
    if (line.kind !== "add" && line.kind !== "remove") {
      const item = { line, sourceIndex: index++ };
      rows.push({ left: item, right: item });
      continue;
    }
    const removed: IndexedDiffLine[] = [], added: IndexedDiffLine[] = [];
    while (index < lines.length) {
      const current = lines[index]!;
      if (current.kind !== "add" && current.kind !== "remove") break;
      (current.kind === "remove" ? removed : added).push({ line: current, sourceIndex: index++ });
    }
    for (const row of alignChanges(removed, added)) rows.push(row);
  }
  return rows;
}

export function changedCharacterRanges(left: string, right: string): { left: [number, number] | null; right: [number, number] | null } {
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  let leftEnd = left.length, rightEnd = right.length;
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) { leftEnd--; rightEnd--; }
  return { left: leftEnd > start ? [start, leftEnd] : null, right: rightEnd > start ? [start, rightEnd] : null };
}
