import type { IssueViewState } from "@multica/core/issues/stores/view-store";

export function isAssignedToViewer(state: IssueViewState, userId?: string | null) {
  return !!userId && state.assigneeFilters.length === 1 &&
    state.assigneeFilters[0]?.type === "member" && state.assigneeFilters[0].id === userId &&
    !state.includeNoAssignee && !state.negatedFilters.includes("assignee") &&
    state.assigneeTypeFilter === "all";
}
