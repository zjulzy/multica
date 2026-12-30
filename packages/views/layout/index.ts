export { AppRail } from "./app-rail";
export { AgentStatusHub } from "./agent-status-hub";
export { AppShellProvider, useAppShell, useListColumnCollapsed } from "./app-shell-context";
export { ListColumn } from "./list-column";
export { SharedPinnedSection } from "./panels/shared-pinned-section";
export { RAIL_ICON_BUTTON_CLASS } from "./rail-styles";
export { AppBottomBar } from "./bottom-bar";
export { CompactNavSheet } from "./compact-nav-sheet";
export { ShellRouteDataPrefetch } from "./route-data-prefetch";
export { SpacePanel } from "./space-panel";
export { PersistentPinsProvider } from "./persistent-pins-context";
export { KeptRowsRelease } from "./panels/work-panel";
export { V1DocsTreeColumn, useV1DocsTreeVisible } from "./v1-docs-tree-column";
export { V1CompactNavSheet, V1Sidebar } from "./v1-sidebar";
export {
  CollectionCreateButton,
  CollectionDisplayButton,
  CollectionFilterButton,
  CollectionPageHeader,
  CollectionPageState,
  CollectionResetButton,
  CollectionScopeItems,
  CollectionSearch,
  type CollectionScopeOption,
} from "./collection-page";
export {
  OBJECT_PAGE_BODY,
  ObjectIconMark,
  ObjectIdentity,
  ObjectPage,
  ObjectPanelSection,
  ObjectProperty,
  ObjectSection,
  ObjectSectionAction,
  ObjectSectionCard,
} from "./object-page";
export { ROUTE_ICON_COMPONENTS, routeIconForPath } from "./route-icon-components";
export {
  useTabPresentation,
  ResourceLeadingVisual,
} from "./tab-presentation";
export type { TabPresentationResult } from "./tab-presentation";
export { DashboardGuard } from "./dashboard-guard";
export { AppShellCard, DashboardLayout } from "./dashboard-layout";
export { useDashboardGuard } from "./use-dashboard-guard";
export { AppShellCanvasSkeleton, AppShellSkeleton } from "./workspace-loader";
export { WorkspacePresencePrefetch } from "./workspace-presence-prefetch";
export { GlobalShortcuts } from "./global-shortcuts";
export { PageHeaderPortalProvider, PageHeader, usePageHeaderPortalTarget } from "./page-header";
export { PreferenceSaveFailureToast } from "./preference-save-failure-toast";
export { NewIssueButton, SearchButton, openCreateIssueForPath } from "./global-actions";
export { NavigationProgress } from "./navigation-progress";
