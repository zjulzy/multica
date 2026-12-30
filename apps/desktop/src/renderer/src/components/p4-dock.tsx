import { useP4Copy } from "./p4-copy";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useCanonicalIssue } from "@multica/core/issues/canonical-id";
import { issueTasksOptions } from "@multica/core/issues/queries";
import { agentListOptions, memberListOptions } from "@multica/core/workspace/queries";
import { useRenderedRouteStore } from "@/stores/rendered-route-store";
import { parsePinnedIssueRoute } from "./pinned-issue-route";
import { issueIdentifiers } from "../../../shared/p4-issue-match";
import { P4DiffView } from "./p4-diff-view";
import { chooseP4AskAgent, formatP4AskMention } from "./p4-ask-agent";
import { useP4LayoutStore } from "./p4-layout-store";
import { P4ResizeHandle } from "./p4-resize-handle";
import { AlertCircle, FileCode, FolderGit2, GitPullRequest, Loader2, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, RefreshCw, Sparkles, Undo2 } from "@multica/ui/icons";
import "./p4-dock.css";

type Row = Record<string, string>;
export function P4Dock({ workspaceId, maximized = false, onToggleMaximize }: { workspaceId: string; maximized?: boolean; onToggleMaximize?: () => void }) {
  const copy = useP4Copy();
  const actionLabels: Record<string, string> = { edit: copy.edit, add: copy.add, delete: copy.delete, "move/add": copy.moveAdd, "move/delete": copy.moveDelete, integrate: copy.integrate, branch: copy.branch };
  const workspaceRef = useRef<HTMLDivElement>(null);
  const clWidth = useP4LayoutStore((s) => s.clWidth);
  const fileWidth = useP4LayoutStore((s) => s.fileWidth);
  const listsVisible = useP4LayoutStore((s) => s.listsVisible);
  const setClWidth = useP4LayoutStore((s) => s.setClWidth);
  const setFileWidth = useP4LayoutStore((s) => s.setFileWidth);
  const setListsVisible = useP4LayoutStore((s) => s.setListsVisible);
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const route = useRenderedRouteStore((s) => s.pathname);
  const issueRoute = useMemo(() => parsePinnedIssueRoute(route), [route]);
  const { issue, canonicalId } = useCanonicalIssue(workspaceId, issueRoute?.issue ?? "");
  const { identifier, title, description } = issue ?? {};
  const ids = useMemo(() => title != null ? issueIdentifiers(identifier ?? "", title, description ?? "") : [], [identifier, title, description]);
  const [refresh, setRefresh] = useState(0);
  const [changes, setChanges] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null);
  const [files, setFiles] = useState<Row[]>([]);
  const [file, setFile] = useState<Row | null>(null);
  const [diff, setDiff] = useState("");
  const [selection, setSelection] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [asking, setAsking] = useState(false);
  // Keep the memoized diff mounted without rewriting highlighted text on mouseup.
  const loadFullContext = useMemo(() => {
    if (!selected || !file) return undefined;
    return () => window.desktopAPI.p4FileDiff(ids, selected.client, selected.change, file.depotFile, true);
  }, [ids, selected, file]);
  useEffect(() => {
    let cancelled = false;
    setSelected(null); setFiles([]); setFile(null); setDiff(""); setSelection(""); setError(""); setChanges([]);
    if (!issueRoute || !ids.length) { setLoading(false); return; }
    setLoading(true);
    void window.desktopAPI.p4IssueChanges(ids).then((value) => { if (!cancelled) setChanges(value); }).catch((e) => { if (!cancelled) setError(String(e)); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [canonicalId, issueRoute, ids, refresh]);
  useEffect(() => {
    let cancelled = false;
    setFiles([]); setFile(null); setDiff(""); setSelection("");
    if (!selected) { setLoadingFiles(false); return; }
    setLoadingFiles(true);
    void window.desktopAPI.p4ChangeFiles(ids, selected.client, selected.change).then((value) => { if (!cancelled) setFiles(value); }).catch((e) => { if (!cancelled) setError(String(e)); }).finally(() => { if (!cancelled) setLoadingFiles(false); });
    return () => { cancelled = true; };
  }, [selected, ids]);
  useEffect(() => {
    let cancelled = false;
    setDiff(""); setSelection("");
    if (!selected || !file) { setLoadingDiff(false); return; }
    setLoadingDiff(true);
    void window.desktopAPI.p4FileDiff(ids, selected.client, selected.change, file.depotFile).then((value) => { if (!cancelled) setDiff(value); }).catch((e) => { if (!cancelled) setError(String(e)); }).finally(() => { if (!cancelled) setLoadingDiff(false); });
    return () => { cancelled = true; };
  }, [selected, file, ids]);
  const ask = async () => {
    if (!issue || !issueRoute || !canonicalId || !selected || !file || !selection || selection.length > 45000 || asking) return;
    const sourceRoute = issueRoute;
    const sourceIssue = issue;
    const ticks = "`".repeat(Math.max(3, ...Array.from(selection.matchAll(/`+/g), (m) => m[0].length + 1)));
    setAsking(true);
    try {
      const [agentsResult, tasksResult, membersResult] = await Promise.allSettled([
        queryClient.fetchQuery({ ...agentListOptions(workspaceId), retry: false }),
        queryClient.fetchQuery({ ...issueTasksOptions(canonicalId, false, "history"), retry: false }),
        queryClient.fetchQuery({ ...memberListOptions(workspaceId), retry: false }),
      ]);
      const currentRoute = parsePinnedIssueRoute(useRenderedRouteStore.getState().pathname);
      if (!mounted.current || currentRoute?.slug !== sourceRoute.slug || currentRoute.issue !== sourceRoute.issue) return;
      const agents = agentsResult.status === "fulfilled" ? agentsResult.value : [];
      const tasks = tasksResult.status === "fulfilled" ? tasksResult.value : [];
      const members = membersResult.status === "fulfilled" ? membersResult.value : [];
      const role = members.find((member) => member.user_id === userId)?.role ?? null;
      const agent = chooseP4AskAgent(sourceIssue, tasks, agents, userId, role);
      const mention = agent ? `${formatP4AskMention(agent)} ` : "";
      const text = `${mention}请帮我看看以下代码：\n\nCL ${selected.change} · ${file.depotFile}\n\n${ticks}diff\n${selection}\n${ticks}\n\n我的问题：`;
      window.dispatchEvent(new CustomEvent("multica:append-issue-comment", { detail: { issueId: canonicalId, text } }));
    } finally {
      if (mounted.current) setAsking(false);
    }
  };
  const buttonStyle = "rounded-md focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40";
  return <div className="p4-dock flex min-h-0 min-w-0 flex-1 flex-col text-sm" onKeyDown={(event) => {
    if (!event.defaultPrevented && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      const trigger = event.currentTarget.querySelector<HTMLButtonElement>(".p4-find-trigger");
      if (trigger) { event.preventDefault(); event.stopPropagation(); trigger.click(); }
    }
  }}>
    <div className="p4-dock-toolbar flex min-h-11 items-center gap-3 border-b px-4">
      <span className="p4-dock-icon grid size-7 place-items-center rounded-md"><GitPullRequest aria-hidden className="size-4" /></span>
      <strong className="shrink-0">P4</strong><span className="h-4 w-px bg-border" />
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={issue?.title}>{issue?.identifier ?? copy.openIssue}{issue?.title ? ` · ${issue.title}` : ""}</span>
      <button type="button" aria-label={listsVisible ? copy.hideLists : copy.showLists} title={listsVisible ? copy.hideLists : copy.showLists} className={`${buttonStyle} p4-dock-action flex items-center gap-1.5 px-2 py-1.5`} onClick={() => setListsVisible(!listsVisible)}>{listsVisible ? <PanelLeftClose aria-hidden className="size-4" /> : <PanelLeftOpen aria-hidden className="size-4" />}{copy.lists}</button>
      {onToggleMaximize && <button type="button" aria-label={maximized ? copy.restoreDock : copy.maximizeDiff} title={maximized ? copy.restoreDock : copy.maximizeDiff} className={`${buttonStyle} p4-dock-action flex items-center gap-1.5 px-2 py-1.5`} onClick={onToggleMaximize}>{maximized ? <Minimize2 aria-hidden className="size-4" /> : <Maximize2 aria-hidden className="size-4" />}{maximized ? copy.restore : copy.maximize}</button>}
      <button type="button" aria-label={copy.refresh} title={copy.refresh} className={`${buttonStyle} p4-dock-action flex items-center gap-1.5 px-2.5 py-1.5`} onClick={() => setRefresh((n) => n + 1)}><RefreshCw aria-hidden className="size-3.5" />{copy.refresh}</button>
    </div>
    {error && <div role="alert" className="flex items-center gap-2 border-b px-4 py-2 text-destructive"><AlertCircle aria-hidden className="size-4 shrink-0" /><span className="min-w-0 break-words">{error}</span></div>}
    {!issueRoute ? <div className="p4-dock-empty"><FolderGit2 aria-hidden /><span>{copy.intro}</span></div> : !ids.length ? <div className="p4-dock-empty"><FolderGit2 aria-hidden /><span>{copy.noId}</span></div> : loading ? <div className="p4-dock-empty"><Loader2 aria-hidden className="animate-spin" /><span>{copy.checking}</span></div> : <div ref={workspaceRef} className="flex min-h-0 flex-1 overflow-x-auto" style={{ "--p4-cl-width": `${clWidth}px`, "--p4-file-width": `${fileWidth}px` } as CSSProperties}>
      {listsVisible && <><section aria-label={copy.related} className="p4-dock-list flex shrink-0 flex-col" style={{ width: "var(--p4-cl-width)" }}>
        <div className="p4-dock-list-heading"><span>{copy.related}</span><span className="p4-dock-count">{changes.length}</span></div>
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {changes.length === 0 && <div className="p4-dock-list-empty">{copy.noMatches}</div>}
          {changes.map((row) => <button key={`${row.client}:${row.change}`} type="button" aria-pressed={selected === row} title={[row.desc, row.client].join("\n")} onClick={() => { setError(""); if (selected !== row) { setSelection(""); setFile(null); } setSelected(row); }} className="p4-dock-item w-full text-left">
            <span className="flex items-center gap-2"><FolderGit2 aria-hidden className="size-4 shrink-0 text-primary" /><strong className="min-w-0 flex-1 truncate">{`CL ${row.change}`}</strong></span>
            <span className="mt-1 block truncate pl-6">{row.desc}</span><span className="mt-0.5 block truncate pl-6 text-xs text-muted-foreground">{row.client}</span>
          </button>)}
        </div>
      </section>
      <P4ResizeHandle target={workspaceRef} variable="--p4-cl-width" label={copy.resizeChanges} value={clWidth} min={100} max={500} unit="px" onCommit={setClWidth} />
      <section aria-label={copy.files} className="p4-dock-list flex shrink-0 flex-col" style={{ width: "var(--p4-file-width)" }}>
        <div className="p4-dock-list-heading"><span>{copy.files}</span>{selected && !loadingFiles && <span className="p4-dock-count">{files.length}</span>}</div>
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {!selected ? <div className="p4-dock-list-empty">{copy.chooseChange}</div> : loadingFiles ? <div className="p4-dock-list-empty">{copy.loadingFiles}</div> : files.length === 0 && !error ? <div className="p4-dock-list-empty">{copy.emptyChange}</div> : null}
          {files.map((row) => <button key={row.depotFile} type="button" aria-pressed={file === row} title={row.depotFile} onClick={() => { setError(""); if (file !== row) setSelection(""); setFile(row); }} className="p4-dock-item flex w-full items-center gap-2 text-left">
            <FileCode aria-hidden className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">{row.depotFile.split("/").at(-1)}</span><span className="p4-dock-file-action">{actionLabels[row.action] ?? row.action}</span>
          </button>)}
        </div>
      </section><P4ResizeHandle target={workspaceRef} variable="--p4-file-width" label={copy.resizeFiles} value={fileWidth} min={100} max={500} unit="px" onCommit={setFileWidth} /></>}
      <section aria-label={copy.diff} className="flex min-w-[280px] flex-1 flex-col">
        <div className="p4-dock-diff-header flex min-h-11 items-center gap-3 border-b px-4">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={file?.depotFile}>{file?.depotFile ?? copy.chooseDiff}</span>
          <button type="button" title={selection ? copy.append : copy.selectCode} disabled={!selection || selection.length > 45000 || asking} className={`${buttonStyle} p4-dock-ask flex shrink-0 items-center gap-1.5 px-3 py-1.5 font-medium`} onClick={() => void ask()}>{asking ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <Sparkles aria-hidden className="size-3.5" />}{copy.ask}</button>
          <button type="button" disabled={!file || !selected} className={`${buttonStyle} p4-dock-action flex shrink-0 items-center gap-1.5 px-2.5 py-1.5`} onClick={() => { if (selected && file) void window.desktopAPI.p4RevertFile(ids, selected.client, selected.change, file.depotFile).then((done) => { if (done) setRefresh((n) => n + 1); }).catch((e) => setError(String(e))); }}><Undo2 aria-hidden className="size-3.5" />{copy.revert}</button>
        </div>
        {loadingDiff ? <div className="p4-dock-empty"><Loader2 aria-hidden className="animate-spin" /><span>{copy.loadingDiff}</span></div> : diff && file && selected ? <P4DiffView key={`${selected.client}:${selected.change}:${file.depotFile}`} diff={diff} path={file.depotFile} onSelection={setSelection} onLoadFullContext={loadFullContext} /> : <div className="p4-dock-empty"><GitPullRequest aria-hidden /><span>{file ? copy.noDiff : copy.chooseFile}</span><span className="text-xs">{file ? "" : copy.hint}</span></div>}
      </section>
    </div>}
  </div>;
}
