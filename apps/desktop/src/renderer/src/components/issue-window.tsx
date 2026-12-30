import { useEffect, useRef, useState } from "react";
import { setCurrentWorkspace } from "@multica/core/platform";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { useWorkspaceList } from "@multica/core/workspace";
import { WorkspacePresencePrefetch } from "@multica/views/layout";
import { parseIssueWindowRequest, type IssueWindowContext } from "../../../shared/issue-window";
import { EntityWindow } from "./entity-window";

/** Boot auth, workspace and shared issue dependencies before assignment. */
export function EmbeddedPoolWindow({ context }: { context: IssueWindowContext }) {
  const [assigned, setAssigned] = useState<IssueWindowContext | null>(null);
  const sent = useRef(false);
  const { workspaces, ready, unavailable } = useWorkspaceList({ enabled: true });
  const workspace = workspaces.find((item) => item.slug === context.workspaceSlug);
  if (workspace) setCurrentWorkspace(context.workspaceSlug, workspace.id);
  useEffect(() => window.desktopAPI.onEmbeddedPoolAssigned((raw) => {
    const next = parseIssueWindowRequest(raw);
    if (next && next.workspaceSlug === context.workspaceSlug) setAssigned(next);
  }), [context.workspaceSlug]);
  useEffect(() => {
    if (!assigned && ready && !unavailable && workspace && !sent.current) {
      sent.current = true;
      window.desktopAPI.sendEmbeddedPoolReady();
    }
  }, [assigned, ready, unavailable, workspace]);
  if (assigned) return <IssueWindow context={assigned} />;
  return workspace ? <WorkspaceSlugProvider slug={context.workspaceSlug}><WorkspacePresencePrefetch /></WorkspaceSlugProvider> : null;
}

export function IssueWindow({ context }: { context: IssueWindowContext }) {
  return <EntityWindow context={context} />;
}
