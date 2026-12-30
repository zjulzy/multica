import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createChatStore, registerChatStore } from "@multica/core/chat";
import { I18nProvider } from "@multica/core/i18n/react";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { RESOURCES } from "@multica/views/locales";


// The shell resolves the mocked `getCurrentSlug()` against the workspace list
// before mounting workspace-scoped chrome, so the list has to contain it or
// the rail under test never renders. Gating behaviour itself is covered by
// desktop-layout.workspace-gate.test.tsx.
const WORKSPACES = [{ id: "ws-1", slug: "acme" }];

// The shell is the only thing under test here, so everything it mounts around
// the rail is stubbed out. What survives is the pair that has to agree:
// `WindowToolbar`'s own trigger, and the `hasExternalTrigger` the provider
// publishes to every page header inside the canvas.
vi.mock("@/hooks/use-tab-history", () => ({
  useTabHistory: () => ({
    canGoBack: false,
    canGoForward: false,
    historyEntries: [],
    historyIndex: 0,
    browsingHistory: [],
    goBack: vi.fn(),
    goForward: vi.fn(),
    goToHistoryIndex: vi.fn(),
  }),
  useNavigationInputBindings: () => {},
}));

vi.mock("@/platform/navigation", () => ({
  DesktopNavigationProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  routeContentLinkPath: vi.fn(),
}));

vi.mock("@multica/core/paths", () => ({
  WorkspaceSlugProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  paths: { workspace: () => ({ inbox: () => "/acme/inbox", chat: () => "/acme/chat" }) },
  useCurrentWorkspace: () => null,
}));

vi.mock("@multica/core/platform", () => ({
  getCurrentSlug: () => "acme",
  subscribeToCurrentSlug: () => () => {},
}));

vi.mock("@multica/core/workspace", () => ({
  workspaceListOptions: () => ({
    queryKey: ["workspace-list"],
    queryFn: async () => WORKSPACES,
  }),
}));

vi.mock("@multica/views/navigation", () => ({
  useNavigation: () => ({ push: vi.fn(), pathname: "/acme/issues" }),
  AppLink: ({ href, children, ...props }: { href: string; children: ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a>,
}));

vi.mock("@multica/views/platform", () => ({
  useDesktopUnreadBadge: () => {},
}));

vi.mock("@multica/views/layout", () => ({
  AppRail: ({ bottomSlot, extraItems }: { bottomSlot?: ReactNode; extraItems?: ReactNode }) => <div data-testid="rail-hub">{bottomSlot}<ul>{extraItems}</ul></div>,
  AgentStatusHub: ({ compact }: { compact?: boolean }) => <div data-testid={compact ? "compact-hub" : "expanded-hub"} />,
  PageHeaderPortalProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  PersistentPinsProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  AppBottomBar: ({ placement }: { placement?: string }) => <div data-testid="official-bar" data-placement={placement} />,
  SearchButton: () => <button data-action="search">Search</button>,
  NewIssueButton: () => <button data-action="new-issue">New issue</button>,
  RAIL_ICON_BUTTON_CLASS: "",
  AppShellProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  CompactNavSheet: () => null,
  GlobalShortcuts: () => null,
  NavigationProgress: () => null,
  PreferenceSaveFailureToast: () => null,
  ShellRouteDataPrefetch: ({ children }: { children: ReactNode }) => <>{children}</>,
  SpacePanel: ({ bottomSlot }: { bottomSlot?: ReactNode }) => {
    const { open } = useSidebar();
    return open ? <div data-testid="panel-hub">{bottomSlot}</div> : null;
  },
  // In a panel space the shell's toggleNav is the sidebar toggle.
  useAppShell: () => ({ hasPanel: true, toggleNav: useSidebar().toggleSidebar }),
  useTabPresentation: () => ({ visual: { kind: "icon", icon: "Inbox" }, title: "" }),
  ResourceLeadingVisual: () => null,
}));

vi.mock("@multica/views/modals/registry", () => ({ ModalRegistry: () => null }));
vi.mock("@multica/views/search", () => ({
  SearchCommand: () => null,
}));
vi.mock("@multica/views/chat", () => ({ FloatingChat: () => null, ChatDockVisibilityProvider: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@multica/views/chat/floating-chat", () => ({ FloatingChat: () => null }));
vi.mock("@multica/views/star-prompt", () => ({ StarPrompt: () => null }));
vi.mock("@multica/views/whats-new", () => ({ WhatsNewDeck: () => null }));
vi.mock("@multica/views/layout-tour", () => ({ LayoutTour: () => null }));
vi.mock("@multica/views/billing", () => ({ WorkspaceTrialNotices: () => null }));
vi.mock("@multica/views/projects/components/project-chat-activity", () => ({
  ProjectActivityProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("./update-notification", () => ({
  UpdatePromptProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  UpdatePromptCornerCard: () => null,
  UpdateRailEntry: () => null,
  useUpdatePromptSafe: () => ({
    version: null,
    shouldAutoOpen: false,
    isDeferred: false,
    dismiss: () => {},
    install: () => {},
  }),
}));
vi.mock("./tab-bar", () => ({ TabBar: () => null }));
vi.mock("./window-overlay", () => ({ WindowOverlay: () => null }));

// Stands in for whatever page the active tab is showing. Reports the one fact
// a `PageHeader` reads before deciding to render its own fallback trigger.
vi.mock("./tab-content", () => ({
  TabContent: () => {
    const { hasExternalTrigger, isCompact, setOpen, state } = useSidebar();
    return (
      <div
        data-compact={isCompact}
        data-external-trigger={hasExternalTrigger}
        data-sidebar-state={state}
        data-testid="page-content"
      >
        <button type="button" onClick={() => setOpen(false)}>
          Collapse sidebar
        </button>
        <button type="button" onClick={() => setOpen(true)}>
          Expand sidebar
        </button>
      </div>
    );
  },
}));

const { DesktopShell } = await import("./desktop-layout");
const { useDesktopPrefsStore } = await import("@/stores/desktop-prefs-store");

function renderShell(desktopOverrides: Record<string, unknown> = {}) {
  (
    window as unknown as { desktopAPI: Record<string, unknown> }
  ).desktopAPI = {
    onNavigationGesture: () => () => {},
    onInboxOpen: () => () => {},
    ...desktopOverrides,
  };

  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  qc.setQueryData(["workspace-list"], WORKSPACES);

  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider locale="en" resources={RESOURCES}>
        <DesktopShell />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.matchMedia = (query: string) => ({ matches: query === "(max-width: 767px)" && window.innerWidth <= 767, media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1280,
  });
  localStorage.clear();
  useDesktopPrefsStore.setState({ liworkMonitorEnabled: true, performanceMonitorEnabled: true });
});

describe("DesktopShell sidebar trigger", () => {
  it("keeps search and new issue actions accessible in the top bar", () => {
    const view = renderShell();
    const header = view.container.querySelector('[data-slot="main-top-bar"]');
    expect(header?.querySelector('[data-action="search"]')).toBeInTheDocument();
    expect(header?.querySelector('[data-action="new-issue"]')).toBeInTheDocument();
  });
  it("places the official chat controls in the top bar", () => {
    const view = renderShell();
    const bar = view.getByTestId("official-bar");
    expect(bar).toHaveAttribute("data-placement", "top");
    expect(bar.closest('[data-slot="main-top-bar"]')).not.toBeNull();
    expect(bar.compareDocumentPosition(view.getByRole("button", { name: "Search" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("offers the performance entry and respects its preference", () => {
    const view = renderShell();
    expect(view.getByRole("link", { name: "Performance" })).toHaveAttribute("href", "/acme/performance");
    act(() => useDesktopPrefsStore.getState().setPerformanceMonitorEnabled(false));
    expect(view.queryByRole("link", { name: "Performance" })).not.toBeInTheDocument();
  });
  it("offers the LiWork entry and respects its preference", () => {
    const view = renderShell();
    const link = view.getByRole("link", { name: "LiWork" });
    expect(link).toHaveAttribute("href", "/acme/liwork");
    expect(link.querySelector("svg path")).not.toBeNull();
    act(() => useDesktopPrefsStore.getState().setLiworkMonitorEnabled(false));
    expect(view.queryByRole("link", { name: "LiWork" })).not.toBeInTheDocument();
  });
  it("keeps the agent hub in the rail when the sidebar is expanded or collapsed", () => {
    const { getByTestId, queryByTestId } = renderShell();
    expect(getByTestId("compact-hub")).toBeInTheDocument();
    expect(queryByTestId("expanded-hub")).toBeNull();
    fireEvent.click(getByTestId("page-content").querySelector("button")!);
    expect(getByTestId("compact-hub")).toBeInTheDocument();
    expect(queryByTestId("expanded-hub")).toBeNull();
  });
  // The window toolbar parks a trigger beside the traffic lights that never
  // scrolls away, so nothing inside the canvas may add a second one. Desktop
  // windows often sit in the band where `PageHeader`'s fallback trigger
  // renders, so every page used to stack an identical icon 50px under
  // this one — and a third when a list/detail surface brought its own header
  // along (MUL-6218).
  it("keeps exactly one trigger and tells page headers not to add another", () => {
    const { container, getByTestId, queryByRole } = renderShell();

    expect(container.querySelectorAll("[data-sidebar='trigger']")).toHaveLength(1);
    expect(getByTestId("page-content")).toHaveAttribute(
      "data-external-trigger",
      "true",
    );
    // The toolbar floats over the 64px rail; the tabs start past the rest
    // of it whether or not the panel inside the card is open.
    const mainTopBar = container.querySelector('[data-slot="main-top-bar"]');
    expect(mainTopBar).toHaveStyle({ paddingLeft: "136px" });

    fireEvent.click(
      container.querySelector('[data-sidebar="trigger"]')!,
    );
    expect(getByTestId("page-content")).toHaveAttribute(
      "data-sidebar-state",
      "collapsed",
    );
    expect(mainTopBar).toHaveStyle({ paddingLeft: "136px" });
    expect(queryByRole("status", { name: /loading workspace/i })).toBeNull();
  });

  it("keeps full clearance for compact layouts in either sidebar state", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 700,
    });

    const { container, getByRole, getByTestId } = renderShell();
    const mainTopBar = container.querySelector('[data-slot="main-top-bar"]');

    expect(getByTestId("page-content")).toHaveAttribute("data-compact", "true");
    expect(getByTestId("page-content")).toHaveAttribute(
      "data-sidebar-state",
      "expanded",
    );
    expect(mainTopBar).toHaveStyle({ paddingLeft: "200px" });

    fireEvent.click(getByRole("button", { name: "Collapse sidebar" }));
    expect(getByTestId("page-content")).toHaveAttribute(
      "data-sidebar-state",
      "collapsed",
    );
    expect(mainTopBar).toHaveStyle({ paddingLeft: "200px" });

    fireEvent.click(getByRole("button", { name: "Expand sidebar" }));
    expect(getByTestId("page-content")).toHaveAttribute(
      "data-sidebar-state",
      "expanded",
    );
    expect(mainTopBar).toHaveStyle({ paddingLeft: "200px" });
  });

  it("reclaims top-bar clearance in macOS fullscreen and marks Windows titleBarOverlay", () => {
    let onFullScreen: ((fullScreen: boolean) => void) | null = null;
    const { container, unmount } = renderShell({
      appInfo: { version: "0.14.1", os: "macos" },
      isFullScreen: () => false,
      onFullScreenChanged: (cb: (fullScreen: boolean) => void) => {
        onFullScreen = cb;
        return () => {
          onFullScreen = null;
        };
      },
    });

    const mainTopBar = container.querySelector('[data-slot="main-top-bar"]');
    expect(mainTopBar).toHaveStyle({ paddingLeft: "136px" });
    expect(mainTopBar).not.toHaveAttribute("data-titlebar-overlay");

    act(() => onFullScreen?.(true));
    expect(mainTopBar).toHaveStyle({ paddingLeft: "60px" });
    unmount();

    const winRender = renderShell({
      appInfo: { version: "0.14.1", os: "windows" },
      isFullScreen: () => false,
      onFullScreenChanged: () => () => {},
    });
    const winTopBar = winRender.container.querySelector('[data-slot="main-top-bar"]');
    expect(winTopBar).toHaveStyle({ paddingLeft: "60px" });
    expect(winTopBar).toHaveAttribute("data-titlebar-overlay", "true");
  });

  it("keeps desktop canvas framing and chat menu shortcuts working on touch-primary Windows devices", () => {
    const toggleSpy = vi.fn();
    const startNewChatSpy = vi.fn();
    const chatStore = createChatStore({
      storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });
    chatStore.setState({
      floatingChatEnabled: true,
      toggle: toggleSpy,
      startNewChat: startNewChatSpy,
    });
    registerChatStore(chatStore);

    const matchMediaSpy = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList);

    let onAppMenuCommand: ((cmd: string) => void) | null = null;
    try {
      const { container } = renderShell({
        appInfo: { version: "0.17.0", os: "windows" },
        onAppMenuCommand: (cb: (cmd: string) => void) => {
          onAppMenuCommand = cb;
          return () => {
            onAppMenuCommand = null;
          };
        },
      });

      const canvas = container.querySelector('[data-slot="main-canvas"]');
      expect(canvas).toHaveClass("mb-2");
      expect(canvas?.querySelector('[data-slot="desktop-content-card"]')).toHaveClass("ring-hairline", "ring-page-border");
      expect(canvas).not.toHaveClass("md:pointer-coarse:mb-2");

      act(() => {
        onAppMenuCommand?.("toggle-chat");
        onAppMenuCommand?.("new-chat");
      });

      expect(toggleSpy).toHaveBeenCalledTimes(1);
      expect(startNewChatSpy).toHaveBeenCalledTimes(1);
    } finally {
      matchMediaSpy.mockRestore();
    }
  });
});
