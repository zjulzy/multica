import { useP4Copy } from "./p4-copy";
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { isImeComposing } from "@multica/core/utils";
import { ChevronDown, ChevronUp, Columns2, Rows3, Search, X } from "@multica/ui/icons";
import { highlightToLines, languageForPath } from "../../../../../../packages/views/common/task-transcript/diff-highlight";
import "../../../../../../packages/views/editor/styles/code.css";
import { parseP4Diff } from "./p4-diff-lines";
import { alignP4Diff, changedCharacterRanges } from "./p4-side-by-side";
import { useP4LayoutStore } from "./p4-layout-store";
import { P4ResizeHandle } from "./p4-resize-handle";

type Match = { line: number; start: number; end: number };
function textRange(root: HTMLElement, from: number, to: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let offset = 0, first: Text | null = null, last: Text | null = null, start = 0, end = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text, next = offset + text.length;
    if (!first && from < next) { first = text; start = from - offset; }
    if (first && to <= next) { last = text; end = to - offset; break; }
    offset = next;
  }
  if (!first || !last) return null;
  const range = document.createRange(); range.setStart(first, start); range.setEnd(last, end);
  return range;
}
export const P4DiffView = memo(function P4DiffView({ diff, path, onSelection, onLoadFullContext }: { diff: string; path: string; onSelection: (text: string) => void; onLoadFullContext?: () => Promise<string> }) {
  const copy = useP4Copy();
  const mode = useP4LayoutStore((s) => s.mode);
  const setMode = useP4LayoutStore((s) => s.setMode);
  const splitPercent = useP4LayoutStore((s) => s.splitPercent);
  const setSplitPercent = useP4LayoutStore((s) => s.setSplitPercent);
  const [fullDiff, setFullDiff] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [block, setBlock] = useState(-1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const horizontalRef = useRef<HTMLDivElement>(null);
  const horizontalFillRef = useRef<HTMLDivElement>(null);
  const lastHorizontal = useRef({ old: 0, new: 0 });
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef<Promise<string> | null>(null);
  const content = expanded && fullDiff !== null ? fullDiff : diff;
  const lines = useMemo(() => parseP4Diff(content), [content]);
  const aligned = useMemo(() => alignP4Diff(lines), [lines]);
  const blocks = useMemo(() => {
    const indices: number[] = [];
    let inChange = false;
    lines.forEach((line, index) => {
      const changed = line.kind === "add" || line.kind === "remove";
      if (changed && !inChange) indices.push(index);
      inChange = changed;
    });
    return indices;
  }, [lines]);
  const isActiveChange = (index: number) => block >= 0 && index >= (blocks[block] ?? Infinity) && index < (blocks[block + 1] ?? Infinity) && (lines[index]?.kind === "add" || lines[index]?.kind === "remove");
  const matches = useMemo(() => {
    const result: Match[] = [];
    const needle = query.toLocaleLowerCase();
    if (!needle) return result;
    lines.forEach((line, index) => {
      if (line.kind === "hunk" || line.kind === "message") return;
      const text = line.text.toLocaleLowerCase();
      let pos = text.indexOf(needle);
      while (pos !== -1) { result.push({ line: index, start: pos, end: pos + needle.length }); pos = text.indexOf(needle, pos + needle.length); }
    });
    return result;
  }, [lines, query]);
  const highlighted = useMemo(() => {
    const language = languageForPath(path);
    if (!language || content.length > 500_000) return null;
    const oldText = lines.filter((line) => line.kind === "context" || line.kind === "remove").map((line) => line.text).join("\n");
    const newText = lines.filter((line) => line.kind === "context" || line.kind === "add").map((line) => line.text).join("\n");
    return { old: highlightToLines(oldText, language), new: highlightToLines(newText, language) };
  }, [lines, path, content.length]);
  const syntaxByIndex = useMemo(() => {
    const result = new Map<number, { old?: string; new?: string }>();
    let oldIndex = 0, newIndex = 0;
    lines.forEach((line, index) => {
      if (line.kind === "hunk" || line.kind === "message") return;
      const oldHtml = line.kind !== "add" ? highlighted?.old?.[oldIndex++] : undefined;
      const newHtml = line.kind !== "remove" ? highlighted?.new?.[newIndex++] : undefined;
      result.set(index, { old: oldHtml, new: newHtml });
    });
    return result;
  }, [lines, highlighted]);
  useEffect(() => {
    if (mode !== "split") return;
    const grid = splitRef.current, bar = horizontalRef.current, fill = horizontalFillRef.current;
    if (!grid || !bar || !fill) return;
    const sides = Array.from(grid.querySelectorAll<HTMLElement>("[data-p4-side]"));
    const update = () => {
      const overflow = Math.max(0, ...sides.map((side) => side.scrollWidth - side.clientWidth));
      fill.style.width = `${bar.clientWidth + overflow}px`;
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(bar);
    for (const side of sides) { observer?.observe(side); const pre = side.querySelector("pre"); if (pre) observer?.observe(pre); }
    window.addEventListener("resize", update);
    update();
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); };
  }, [mode, aligned]);
  const load = async () => {
    if (fullDiff !== null) { setExpanded(true); return; }
    if (!onLoadFullContext) return;
    setLoading(true); setError("");
    try {
      pending.current ??= onLoadFullContext();
      const value = await pending.current;
      setFullDiff(value); setExpanded(true);
    } catch { setError(copy.loadError); }
    finally { pending.current = null; setLoading(false); }
  };
  const openFind = () => { setFindOpen(true); void load(); };
  useEffect(() => { if (findOpen) inputRef.current?.focus(); }, [findOpen]);
  const setSplitHorizontal = useCallback((left: number) => {
    for (const side of ["old", "new"] as const) {
      const pane = splitRef.current?.querySelector<HTMLElement>(`[data-p4-side="${side}"]`);
      if (!pane) continue;
      if (Math.abs(pane.scrollLeft - left) > 0.5) pane.scrollLeft = left;
      lastHorizontal.current[side] = pane.scrollLeft;
    }
  }, []);
  const syncSplitScroll = useCallback((source: HTMLElement) => {
    const otherSide = source.dataset.p4Side === "old" ? "new" : "old";
    const other = splitRef.current?.querySelector<HTMLElement>(`[data-p4-side="${otherSide}"]`);
    if (other && Math.abs(other.scrollTop - source.scrollTop) > 0.5) other.scrollTop = source.scrollTop;
    const side = source.dataset.p4Side === "old" ? "old" : "new";
    if (Math.abs(lastHorizontal.current[side] - source.scrollLeft) > 0.5) {
      if (horizontalRef.current) horizontalRef.current.scrollLeft = source.scrollLeft;
      setSplitHorizontal(source.scrollLeft);
    }
  }, [setSplitHorizontal]);
  const scrollToLine = useCallback((index: number) => {
    const container = scrollRef.current;
    const element = container?.querySelector<HTMLElement>(`[data-line-index="${index}"]`);
    if (!container || !element) return;
    const scroller = mode === "split" ? element.closest<HTMLElement>("[data-p4-side]") : container;
    if (!scroller) return;
    const rect = element.getBoundingClientRect(), parent = scroller.getBoundingClientRect();
    scroller.scrollTop += rect.top - parent.top - scroller.clientHeight / 2;
    if (mode === "split") syncSplitScroll(scroller);
  }, [mode, syncSplitScroll]);
  useEffect(() => {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    if (!registry || typeof Highlight === "undefined") return;
    const all = new Highlight(), current = new Highlight();
    const rootsByIndex = new Map<number, HTMLElement[]>();
    scrollRef.current?.querySelectorAll<HTMLElement>("[data-code-index]").forEach((root) => {
      const index = Number(root.dataset.codeIndex);
      const roots = rootsByIndex.get(index) ?? [];
      roots.push(root); rootsByIndex.set(index, roots);
    });
    matches.forEach((match, index) => {
      for (const root of rootsByIndex.get(match.line) ?? []) {
        const range = textRange(root, match.start, match.end);
        if (range) { all.add(range); if (index === active % matches.length) current.add(range); }
      }
    });
    registry.set("p4-find", all); registry.set("p4-find-active", current);
    return () => { registry.delete("p4-find"); registry.delete("p4-find-active"); };
  }, [matches, active, mode, aligned]);
  useEffect(() => {
    const registry = typeof CSS !== "undefined" ? CSS.highlights : undefined;
    if (!registry || typeof Highlight === "undefined") return;
    const oldChanges = new Highlight(), newChanges = new Highlight();
    if (mode === "split") {
      const rootsByIndex = new Map<number, HTMLElement>();
      scrollRef.current?.querySelectorAll<HTMLElement>("[data-code-index]").forEach((root) => {
        rootsByIndex.set(Number(root.dataset.codeIndex), root);
      });
      aligned.forEach(({ left, right }) => {
        if (left?.line.kind !== "remove" || right?.line.kind !== "add") return;
        const changes = changedCharacterRanges(left.line.text, right.line.text);
        for (const [item, offsets, highlight] of [[left, changes.left, oldChanges], [right, changes.right, newChanges]] as const) {
          if (!offsets) continue;
          const root = rootsByIndex.get(item.sourceIndex);
          const range = root && textRange(root, offsets[0], offsets[1]);
          if (range) highlight.add(range);
        }
      });
    }
    registry.set("p4-change-old", oldChanges); registry.set("p4-change-new", newChanges);
    return () => { registry.delete("p4-change-old"); registry.delete("p4-change-new"); };
  }, [mode, aligned]);
  useEffect(() => { if (matches.length) scrollToLine(matches[active % matches.length]!.line); }, [matches, active, scrollToLine]);
  const capture = (element: HTMLElement) => {
    const selected = window.getSelection();
    const anchorSide = selected?.anchorNode?.parentElement?.closest("[data-p4-side]");
    const focusSide = selected?.focusNode?.parentElement?.closest("[data-p4-side]");
    onSelection(selected && element.contains(selected.anchorNode) && element.contains(selected.focusNode) && (mode !== "split" || (!!anchorSide && anchorSide === focusSide)) ? selected.toString() : "");
  };
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={(event) => {
    if (isImeComposing(event)) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") { event.preventDefault(); event.stopPropagation(); openFind(); }
    else if (findOpen && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setFindOpen(false); setQuery(""); }
  }}>
    <div className="p4-diff-controls flex items-center gap-1 border-b px-3 py-1">
      <button type="button" className="p4-diff-button p4-find-trigger" title={copy.findShortcut} aria-label={copy.find} onClick={openFind}><Search size={15} /></button>
      <button type="button" className="p4-diff-button" title={copy.previousChange} aria-label={copy.previousChange} disabled={!blocks.length} onClick={() => { const next = block < 0 ? blocks.length - 1 : (block - 1 + blocks.length) % blocks.length; setBlock(next); scrollToLine(blocks[next]!); }}><ChevronUp size={15} /></button>
      <button type="button" className="p4-diff-button" title={copy.nextChange} aria-label={copy.nextChange} disabled={!blocks.length} onClick={() => { const next = (block + 1) % blocks.length; setBlock(next); scrollToLine(blocks[next]!); }}><ChevronDown size={15} /></button>
      {onLoadFullContext && <button type="button" className="p4-diff-button px-2" disabled={loading} onClick={() => expanded ? setExpanded(false) : void load()}>{loading ? copy.loading : expanded ? copy.collapse : copy.expand}</button>}
      <button type="button" className="p4-diff-button gap-1 px-2" aria-label={mode === "split" ? copy.singleMode : copy.splitMode} onClick={() => { onSelection(""); setMode(mode === "split" ? "single" : "split"); }}>{mode === "split" ? <><Columns2 size={15} />{copy.split}</> : <><Rows3 size={15} />{copy.single}</>}</button>
      {findOpen && <div className="ml-auto flex items-center gap-1"><input ref={inputRef} aria-label={copy.find} placeholder={copy.find} className="p4-diff-search" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter" && matches.length) { event.preventDefault(); setActive((n) => (n + (event.shiftKey ? matches.length - 1 : 1)) % matches.length); } }} /><span className="min-w-12 text-center text-xs text-muted-foreground">{matches.length ? active % matches.length + 1 : 0} / {matches.length}</span><button type="button" aria-label={copy.previousMatch} className="p4-diff-button" disabled={!matches.length} onClick={() => setActive((n) => (n + matches.length - 1) % matches.length)}><ChevronUp size={15} /></button><button type="button" aria-label={copy.nextMatch} className="p4-diff-button" disabled={!matches.length} onClick={() => setActive((n) => (n + 1) % matches.length)}><ChevronDown size={15} /></button><button type="button" aria-label={copy.close} className="p4-diff-button" onClick={() => { setFindOpen(false); setQuery(""); }}><X size={15} /></button></div>}
    </div>
    {error && <div role="alert" className="px-3 py-1 text-destructive">{error}</div>}
    <div ref={scrollRef} tabIndex={0} role="region" aria-label={copy.diffRegion} className={`transcript-code min-h-0 min-w-0 flex-1 select-text ${mode === "split" ? "flex flex-col overflow-hidden" : "overflow-auto"} bg-background font-mono text-xs leading-6`} onMouseUp={(event) => capture(event.currentTarget)} onKeyUp={(event) => capture(event.currentTarget)}>
      {mode === "single" ? <pre className="m-0 min-w-max whitespace-pre py-2 font-inherit">{lines.map((line, index) => {
        if (line.kind === "hunk" || line.kind === "message") return <Fragment key={index}><span data-kind={line.kind} className={line.kind === "hunk" ? "select-none bg-muted/40 px-4 text-muted-foreground" : "px-4 text-muted-foreground"}>{line.text}</span>{"\n"}</Fragment>;
        const syntax = syntaxByIndex.get(index);
        const html = line.kind === "remove" ? syntax?.old : syntax?.new;
        return <Fragment key={index}><span data-line-index={index} data-kind={line.kind} data-p4-active={isActiveChange(index) || undefined} className={line.kind === "add" ? "bg-success/10" : line.kind === "remove" ? "bg-destructive/10" : ""}>
          <span aria-hidden className="sticky left-0 z-[1] inline-block w-20 select-none border-r bg-background/90 px-2 text-right text-muted-foreground/65"><span className="inline-block w-7">{line.oldLine ?? ""}</span><span className="inline-block w-7">{line.newLine ?? ""}</span></span>
          <span className={`inline-block w-6 text-center ${line.kind === "add" ? "text-success" : line.kind === "remove" ? "text-destructive" : "text-muted-foreground"}`}>{line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}</span>
          {html !== undefined ? <span data-code-index={index} className="hljs pr-6" dangerouslySetInnerHTML={{ __html: html }} /> : <span data-code-index={index} className="pr-6">{line.text}</span>}
        </span>{"\n"}</Fragment>;
      })}</pre> : <><div ref={splitRef} className="p4-split-grid" style={{ "--p4-split": `${splitPercent}%` } as CSSProperties}>
        {(["old", "new"] as const).map((side) => <Fragment key={side}>
          {side === "new" && <P4ResizeHandle target={splitRef} variable="--p4-split" label={copy.resizeSplit} value={splitPercent} min={20} max={80} unit="%" onCommit={setSplitPercent} />}
          <section role="region" aria-label={side === "old" ? copy.base : copy.local} data-p4-side={side} className="p4-split-side" onScroll={(event) => syncSplitScroll(event.currentTarget)}>
            <div className="p4-split-header"><span>{side === "old" ? copy.base : copy.local}</span><span className="truncate">{path.split("/").at(-1)}</span></div>
            <pre className="m-0 min-w-max whitespace-pre py-2 font-inherit">{aligned.map((row, rowIndex) => {
              const item = side === "old" ? row.left : row.right;
              if (!item) return <Fragment key={rowIndex}><span className="p4-split-row p4-split-placeholder" aria-hidden> </span>{"\n"}</Fragment>;
              const { line, sourceIndex } = item;
              if (line.kind === "hunk" || line.kind === "message") return <Fragment key={rowIndex}><span data-kind={line.kind} className="p4-split-row p4-split-meta">{line.text}</span>{"\n"}</Fragment>;
              const html = syntaxByIndex.get(sourceIndex)?.[side];
              return <Fragment key={rowIndex}><span data-kind={line.kind} data-line-index={sourceIndex} data-p4-active={isActiveChange(sourceIndex) || undefined} className="p4-split-row"><span aria-hidden className="p4-split-number">{side === "old" ? line.oldLine ?? "" : line.newLine ?? ""}</span><span aria-hidden className="p4-split-sign">{line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}</span>{html !== undefined ? <span data-code-index={sourceIndex} className="hljs pr-6" dangerouslySetInnerHTML={{ __html: html }} /> : <span data-code-index={sourceIndex} className="pr-6">{line.text}</span>}</span>{"\n"}</Fragment>;
            })}</pre>
          </section>
        </Fragment>)}
      </div><div ref={horizontalRef} role="region" aria-label={copy.horizontal} tabIndex={0} className="p4-shared-horizontal" onScroll={(event) => setSplitHorizontal(event.currentTarget.scrollLeft)}><div ref={horizontalFillRef} className="p4-shared-horizontal-fill" /></div></>}
    </div>
  </div>;
});
