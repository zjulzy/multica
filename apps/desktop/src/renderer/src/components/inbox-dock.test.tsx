import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const panelApi = vi.hoisted(() => ({
  collapse: vi.fn(),
  expand: vi.fn(),
  resize: vi.fn(),
  getSize: vi.fn(() => ({ inPixels: 300, asPercentage: 38 })),
  isCollapsed: vi.fn(() => true),
}));
const observedInbox = vi.hoisted(() => [] as Array<{ key: string; inert: boolean }>);

vi.mock("@multica/ui/components/ui/resizable", () => ({
  useDefaultLayout: () => ({
    defaultLayout: { content: 62, "inbox-dock": 38 },
    onLayoutChanged: vi.fn(),
  }),
  usePanelRef: () => ({ current: panelApi }),
  ResizablePanelGroup: ({
    children,
    orientation,
    onLayoutChanged,
    "data-dock-motion": dockMotion,
    onPointerDownCapture,
  }: {
    children: ReactNode;
    orientation: string;
    onLayoutChanged?: (layout: Record<string, number>) => void;
    "data-dock-motion"?: string;
    onPointerDownCapture?: () => void;
  }) => (
    <div data-testid="dock-layout" data-orientation={orientation} data-dock-motion={dockMotion} onPointerDownCapture={onPointerDownCapture}>
      <button type="button" onClick={() => onLayoutChanged?.({ content: 40, "inbox-dock": 60 })}>Finish drag</button>
      {children}
    </div>
  ),
  ResizablePanel: ({
    children,
    id,
    defaultSize,
    minSize,
    maxSize,
    collapsedSize,
    collapsible,
    onResize,
    className,
  }: {
    children: ReactNode;
    id: string;
    defaultSize?: number | string;
    minSize?: number | string;
    maxSize?: number | string;
    collapsedSize?: number | string;
    collapsible?: boolean;
    onResize?: (
      size: { inPixels: number; asPercentage: number },
      id: string,
      previousSize?: { inPixels: number; asPercentage: number },
    ) => void;
    className?: string;
  }) => (
    <section
      data-testid={`panel-${id}`}
      data-default-size={defaultSize}
      data-min-size={minSize}
      data-max-size={maxSize}
      data-collapsed-size={collapsedSize}
      data-collapsible={collapsible}
      data-class-name={className}
    >
      {id === "inbox-dock" && onResize && (
        <>
          <button
            type="button"
            onClick={() =>
              onResize(
                { inPixels: 36, asPercentage: 5 },
                id,
                { inPixels: 300, asPercentage: 38 },
              )
            }
          >
            Simulate drag collapse
          </button>
          <button
            type="button"
            onClick={() => onResize({ inPixels: 300, asPercentage: 38 }, id)}
          >
            Simulate initial restored layout
          </button>
          <button
            type="button"
            onClick={() =>
              onResize(
                { inPixels: 480, asPercentage: 60 },
                id,
                { inPixels: 300, asPercentage: 38 },
              )
            }
          >
            Simulate drag expanded
          </button>
        </>
      )}
      {children}
    </section>
  ),
  ResizableHandle: ({ className, elementRef, onPointerDownCapture, onKeyDownCapture }: { className?: string; elementRef?: React.Ref<HTMLDivElement>; onPointerDownCapture?: React.PointerEventHandler<HTMLDivElement>; onKeyDownCapture?: React.KeyboardEventHandler<HTMLDivElement> }) => <div ref={elementRef} data-testid="dock-resize-handle" className={className} onPointerDownCapture={onPointerDownCapture} onKeyDownCapture={onKeyDownCapture} />,
}));

vi.mock("@multica/views/inbox", () => ({
  InboxSurface: ({
    controller,
    variant,
    layoutId,
    enableGlobalArchiveShortcut,
    contentInert,
    onDockHeaderToggle,
    dockTabAction,
    dockContentVisible,
    dockContentReplacement,
  }: {
    controller: {
      view: string;
      selectedKey: string;
      setView: (view: "archived") => void;
      setSelectedKey: (key: string) => void;
    };
    variant: string;
    layoutId: string;
    enableGlobalArchiveShortcut: boolean;
    contentInert: boolean;
    onDockHeaderToggle: () => void;
    dockTabAction?: ReactNode;
    dockContentVisible?: boolean;
    dockContentReplacement?: ReactNode;
  }) => {
    observedInbox.push({ key: controller.selectedKey, inert: contentInert });
    return (
    <div
      data-testid="inbox-surface"
      data-view={controller.view}
      data-selected-key={controller.selectedKey}
      data-variant={variant}
      data-layout-id={layoutId}
      data-global-shortcut={enableGlobalArchiveShortcut}
      data-content-inert={contentInert}
    >
      <button type="button" onClick={onDockHeaderToggle}>
        {contentInert ? "Expand Inbox" : "Collapse Inbox"}
      </button>
      {dockTabAction}
      {dockContentVisible ? <div data-testid="mock-inbox-content" /> : dockContentReplacement}
      <button type="button" onClick={() => controller.setView("archived")}>
        Show archive
      </button>
      <button type="button" onClick={() => controller.setSelectedKey("issue-9")}>
        Select issue
      </button>
    </div>
    );
  },
}));

const translations = {
  dock: { expand: "Expand Inbox", collapse: "Collapse Inbox", title: "Agents" },
};

vi.mock("./agent-dock", () => ({ AgentDock: ({ requestedAgent }: { requestedAgent: { agentId: string } | null }) => <div data-testid="agent-dock">{requestedAgent?.agentId}</div> }));
vi.mock("./p4-dock", () => ({ P4Dock: ({ maximized, onToggleMaximize }: { maximized: boolean; onToggleMaximize?: () => void }) => <button type="button" onClick={onToggleMaximize}>{maximized ? "还原底栏" : "放大对照"}</button> }));
vi.mock("./chat-dock-surface", () => ({ ChatDockSurface: ({ visible, path }: { visible: boolean; path: string }) => <div data-testid="chat-dock" data-visible={String(visible)} data-path={path} /> }));
vi.mock("./chat-dock-tab", () => ({ ChatDockTab: ({ onClick }: { onClick: () => void }) => <button onClick={onClick}>Chat</button> }));
vi.mock("@multica/views/chat", () => ({ ChatDockVisibilityProvider: ({ children }: { children: ReactNode }) => <>{children}</> }));

vi.mock("@multica/views/i18n", () => ({
  useT: () => ({
    t: (selector: (resources: typeof translations) => string) => selector(translations),
  }),
}));

import { useDesktopPrefsStore } from "@/stores/desktop-prefs-store";
import { useChatDockRequestStore } from "@/stores/chat-dock-request-store";
import { DesktopInboxDockLayout } from "./inbox-dock";

function renderDock({
  enabled = true,
  workspaceId = "workspace-1",
  workspaceSlug = "acme",
}: {
  enabled?: boolean;
  workspaceId?: string | null;
  workspaceSlug?: string | null;
} = {}) {
  return render(
    <DesktopInboxDockLayout enabled={enabled} workspaceId={workspaceId} workspaceSlug={workspaceSlug}>
      <main>Main content</main>
    </DesktopInboxDockLayout>,
  );
}

describe("DesktopInboxDockLayout", () => {
  beforeEach(() => {
    useChatDockRequestStore.getState().clear();
    useDesktopPrefsStore.setState({
      singleTabMode: false,
      inboxDockEnabled: false,
      inboxDockOpen: false,
      inboxDockSize: 38,
      interfaceMotionEnabled: false,
    });
    panelApi.collapse.mockClear();
    panelApi.expand.mockClear();
    panelApi.resize.mockClear();
    panelApi.isCollapsed.mockReturnValue(true);
    panelApi.getSize.mockReturnValue({ inPixels: 300, asPercentage: 38 });
    observedInbox.length = 0;
  });

  it("maximizes P4 and restores the ordinary dock height without changing the saved preference", async () => {
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "P4" }));
    fireEvent.click(screen.getByRole("button", { name: "放大对照" }));
    expect(screen.getByTestId("panel-content")).toHaveAttribute("data-min-size", "0%");
    expect(screen.getByTestId("panel-inbox-dock")).toHaveAttribute("data-max-size", "100%");
    await waitFor(() => expect(panelApi.resize).toHaveBeenLastCalledWith("100%"));
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(38);
    fireEvent.click(screen.getByRole("button", { name: "还原底栏" }));
    await waitFor(() => expect(panelApi.resize).toHaveBeenLastCalledWith("38%"));
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(38);
  });
  it("restores the normal dock size when switching away from maximized P4", async () => {
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "P4" }));
    fireEvent.click(screen.getByRole("button", { name: "放大对照" }));
    await waitFor(() => expect(panelApi.resize).toHaveBeenCalledWith("100%"));
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    await waitFor(() => expect(panelApi.resize).toHaveBeenLastCalledWith("38%"));
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(38);
  });

  it("opens chat inside the dock and switches back to inbox without replacing the main page", () => {
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(screen.getByTestId("chat-dock")).toHaveAttribute("data-visible", "true");
    expect(screen.getByText("Main content")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(screen.queryByTestId("chat-dock")).toBeNull();
  });

  it("waits for the requested workspace before opening its chat target", async () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    useChatDockRequestStore.getState().open("target", "/target/chat?session=s1");
    const { rerender } = render(<DesktopInboxDockLayout enabled workspaceId="old-id" workspaceSlug="old"><main>Main</main></DesktopInboxDockLayout>);
    expect(screen.queryByTestId("chat-dock")).toBeNull();
    expect(useChatDockRequestStore.getState().request?.workspaceSlug).toBe("target");
    rerender(<DesktopInboxDockLayout enabled workspaceId="target-id" workspaceSlug="target"><main>Main</main></DesktopInboxDockLayout>);
    await waitFor(() => expect(screen.getByTestId("chat-dock")).toHaveAttribute("data-path", "/target/chat?session=s1"));
    expect(useChatDockRequestStore.getState().request).toBeNull();
    expect(screen.getByTestId("chat-dock")).toHaveAttribute("data-visible", "true");
  });

  it.each([
    ["disabled", false, "workspace-1"],
    ["without a workspace", true, null],
  ])("returns the main content without a resizable group when %s", (_label, enabled, workspaceId) => {
    renderDock({ enabled, workspaceId });

    expect(screen.getByText("Main content")).toBeInTheDocument();
    expect(screen.queryByTestId("dock-layout")).not.toBeInTheDocument();
  });

  it("starts enabled in a 36px collapsed state while keeping Inbox mounted", () => {
    renderDock();

    expect(screen.getByTestId("dock-layout")).toHaveAttribute("data-orientation", "vertical");
    expect(screen.getByTestId("dock-resize-handle")).toHaveClass("cursor-row-resize");
    expect(screen.getByTestId("panel-inbox-dock")).toHaveAttribute("data-collapsed-size", "36");
    expect(screen.getByTestId("panel-inbox-dock")).toHaveAttribute("data-min-size", "36");
    expect(screen.getByTestId("panel-inbox-dock")).toHaveAttribute("data-default-size", "38%");
    expect(screen.getByTestId("panel-inbox-dock")).toHaveAttribute(
      "data-class-name",
      expect.stringContaining("!overflow-hidden"),
    );
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-content-inert", "true");
    expect(panelApi.collapse).toHaveBeenCalled();
  });

  it("releases collapsed inbox content and restores its selection when reopened", () => {
    renderDock();
    expect(screen.queryByTestId("mock-inbox-content")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(screen.getByTestId("mock-inbox-content")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(screen.queryByTestId("mock-inbox-content")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "issue-9");
  });

  it("expands from the local header action and persists the open state", () => {
    renderDock();

    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));

    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(panelApi.expand).toHaveBeenCalled();
    expect(panelApi.resize).toHaveBeenCalledWith("38%");
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-content-inert", "false");
  });

  it("restores the saved height when the panel is visually collapsed but not marked collapsed", () => {
    useDesktopPrefsStore.setState({ inboxDockSize: 70, interfaceMotionEnabled: true });
    panelApi.isCollapsed.mockReturnValue(false);
    panelApi.getSize.mockReturnValue({ inPixels: 36, asPercentage: 5 });
    renderDock();
    panelApi.resize.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(panelApi.resize).toHaveBeenCalledWith("70%");
  });

  it("restores the saved height after a click even when the panel is just above the collapsed boundary", () => {
    useDesktopPrefsStore.setState({ inboxDockSize: 48, interfaceMotionEnabled: true });
    panelApi.isCollapsed.mockReturnValue(false);
    panelApi.getSize.mockReturnValue({ inPixels: 40, asPercentage: 5.7 });
    renderDock();
    panelApi.resize.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(panelApi.resize).toHaveBeenCalledWith("48%");
  });

  it("does not overwrite the saved expanded height with a non-drag layout report", () => {
    useDesktopPrefsStore.setState({ inboxDockSize: 48, inboxDockOpen: true });
    renderDock();
    panelApi.getSize.mockReturnValue({ inPixels: 40, asPercentage: 5.7 });
    fireEvent.click(screen.getByRole("button", { name: "Finish drag" }));
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(48);
  });

  it("opens the agents tab and switches back to the Inbox without collapsing", () => {
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(screen.getByRole("button", { name: "Agents" })).toHaveClass("bg-primary/15", "border-primary/40", "text-primary");
    expect(screen.getByRole("button", { name: "Agents" })).not.toHaveClass("bg-background");
    expect(screen.getByTestId("agent-dock")).toBeInTheDocument();
    expect(screen.queryByTestId("mock-inbox-content")).not.toBeInTheDocument();
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-content-inert", "true");
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(screen.getByRole("button", { name: "Agents" })).toHaveClass("bg-background");
    expect(screen.queryByTestId("agent-dock")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-inbox-content")).toBeInTheDocument();
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
  });

  it("opens the requested agent and consumes the request", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    const request = { workspaceId: "workspace-1", agentId: "agent-7" };
    const onHandled = vi.fn();
    render(<DesktopInboxDockLayout enabled workspaceId="workspace-1" agentRequest={request} onAgentRequestHandled={onHandled}><main>Main</main></DesktopInboxDockLayout>);
    expect(screen.getByTestId("agent-dock")).toHaveTextContent("agent-7");
    expect(onHandled).toHaveBeenCalledWith(request);
  });

  it("selects the Hub target in the current workspace and returns from archive to inbox", () => {
    const request = { workspaceId: "workspace-1", key: "issue-9" };
    const { rerender } = render(
      <DesktopInboxDockLayout enabled workspaceId="workspace-1" openRequest={request}>
        <main>Main content</main>
      </DesktopInboxDockLayout>,
    );
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "issue-9");
    fireEvent.click(screen.getByRole("button", { name: "Show archive" }));
    rerender(
      <DesktopInboxDockLayout enabled workspaceId="workspace-1" openRequest={{ ...request }}>
        <main>Main content</main>
      </DesktopInboxDockLayout>,
    );
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-view", "inbox");
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "issue-9");
  });

  it("preserves the main page when a previously disabled Dock is temporarily mounted", () => {
    const { rerender } = render(<DesktopInboxDockLayout enabled={false} workspaceId="workspace-1"><main>Main content</main></DesktopInboxDockLayout>);
    const page = screen.getByText("Main content");
    rerender(<DesktopInboxDockLayout enabled workspaceId="workspace-1"><main>Main content</main></DesktopInboxDockLayout>);
    expect(screen.getByText("Main content")).toBe(page);
  });

  it("renders the new Hub target immediately when opening instead of exposing the old selection", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    const { rerender } = render(<DesktopInboxDockLayout enabled workspaceId="workspace-1"><main>Main content</main></DesktopInboxDockLayout>);
    fireEvent.click(screen.getByRole("button", { name: "Select issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    observedInbox.length = 0;
    act(() => {
      useDesktopPrefsStore.setState({ inboxDockOpen: true });
      rerender(<DesktopInboxDockLayout enabled workspaceId="workspace-1" openRequest={{ workspaceId: "workspace-1", key: "issue-new" }}><main>Main content</main></DesktopInboxDockLayout>);
    });
    expect(observedInbox.some((entry) => !entry.inert && entry.key === "issue-9")).toBe(false);
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "issue-new");
  });

  it("keeps the old inbox selection inert on the first render when opening an agent", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    const { rerender } = render(<DesktopInboxDockLayout enabled workspaceId="workspace-1"><main>Main</main></DesktopInboxDockLayout>);
    fireEvent.click(screen.getByRole("button", { name: "Select issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    observedInbox.length = 0;
    act(() => {
      useDesktopPrefsStore.setState({ inboxDockOpen: true });
      rerender(<DesktopInboxDockLayout enabled workspaceId="workspace-1" agentRequest={{ workspaceId: "workspace-1", agentId: "a" }}><main>Main</main></DesktopInboxDockLayout>);
    });
    expect(observedInbox.some((entry) => !entry.inert && entry.key === "issue-9")).toBe(false);
  });

  it("reports a Hub request consumed so it cannot be replayed on a later remount", () => {
    const handled = vi.fn();
    const request = { workspaceId: "workspace-1", key: "issue-9" };
    render(<DesktopInboxDockLayout enabled workspaceId="workspace-1" openRequest={request} onRequestHandled={handled}><main>Main content</main></DesktopInboxDockLayout>);
    expect(handled).toHaveBeenCalledOnce();
    expect(handled).toHaveBeenCalledWith(request);
  });

  it("ignores a Hub request belonging to a different workspace", () => {
    render(
      <DesktopInboxDockLayout enabled workspaceId="workspace-2" openRequest={{ workspaceId: "workspace-1", key: "issue-9" }}>
        <main>Main content</main>
      </DesktopInboxDockLayout>,
    );
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "");
  });

  it("dismisses a temporary Dock when the user collapses it", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: false });
    const dismiss = vi.fn();
    render(<DesktopInboxDockLayout enabled workspaceId="workspace-1" onTemporaryClose={dismiss}><main>Main content</main></DesktopInboxDockLayout>);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(dismiss).toHaveBeenCalledOnce();
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
  });

  it("dismisses a temporary Dock when dragged to the bottom", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: false });
    const dismiss = vi.fn();
    render(<DesktopInboxDockLayout enabled workspaceId="workspace-1" onTemporaryClose={dismiss}><main>Main content</main></DesktopInboxDockLayout>);
    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag collapse" }));
    expect(dismiss).toHaveBeenCalledOnce();
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
  });

  it("enables dock motion only for a header toggle and stops it when a drag starts", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true });
    renderDock();
    const group = screen.getByTestId("dock-layout");
    expect(group).not.toHaveAttribute("data-dock-motion", "on");
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(group).toHaveAttribute("data-dock-motion", "on");
    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    expect(group).not.toHaveAttribute("data-dock-motion", "on");
  });

  it("moves the frozen dock as a bottom-anchored layer during open and close", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true });
    renderDock();
    const inbox = screen.getByTestId("dock-inbox-content");
    vi.spyOn(inbox, "getBoundingClientRect").mockReturnValue({ height: 240 } as DOMRect);
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(inbox).toHaveAttribute("data-dock-motion-phase", "opening");
    expect(inbox.style.position).toBe("absolute");
    expect(inbox.style.bottom).toBe("0px");
    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(inbox).toHaveAttribute("data-dock-motion-phase", "closing");
    expect(inbox.style.position).toBe("absolute");
  });

  it("continues from the current visual position when reversed during motion", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true });
    renderDock();
    const inbox = screen.getByTestId("dock-inbox-content");
    vi.spyOn(inbox, "getBoundingClientRect").mockReturnValue({ height: 240 } as DOMRect);
    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    const closeButton = screen.getByRole("button", { name: "Collapse Inbox" });
    const style = vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform: "matrix(1, 0, 0, 1, 0, 70)" } as CSSStyleDeclaration);
    try {
      fireEvent.click(closeButton);
      expect(inbox.style.getPropertyValue("--dock-motion-start")).toBe("matrix(1, 0, 0, 1, 0, 70)");
      expect(inbox).toHaveAttribute("data-dock-motion-phase", "closing");
    } finally { style.mockRestore(); }
  });

  it("does not freeze or animate the dock when reduced motion is requested", () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    try {
      useDesktopPrefsStore.setState({ interfaceMotionEnabled: true });
      renderDock();
      fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
      expect(screen.getByTestId("dock-layout")).not.toHaveAttribute("data-dock-motion", "on");
      expect(screen.getByTestId("dock-inbox-content")).not.toHaveAttribute("data-dock-motion-phase");
    } finally { window.matchMedia = original; }
  });

  it("animates opening and closing the agents panel while preserving its content during collapse", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true });
    renderDock();
    const group = screen.getByTestId("dock-layout");
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(group).toHaveAttribute("data-dock-motion", "on");
    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(group).toHaveAttribute("data-dock-motion", "on");
    expect(screen.getByTestId("agent-dock")).toBeInTheDocument();
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
  });

  it("switches from Inbox to agents without starting a dock size animation", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true, inboxDockOpen: true });
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Agents" }));
    expect(screen.getByTestId("dock-layout")).not.toHaveAttribute("data-dock-motion", "on");
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
  });

  it("ignores intermediate resize reports during a click animation", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true, inboxDockOpen: true });
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
  });

  it("does not reopen a closed dock on a delayed resize report without a drag", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: false, inboxDockOpen: true });
    renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
  });

  it("accepts keyboard resizing and ignores layout reports after the gesture ends", () => {
    vi.useFakeTimers();
    try {
      renderDock();
      fireEvent.keyDown(screen.getByTestId("dock-resize-handle"), { key: "ArrowUp" });
      fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
      expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
      fireEvent.keyUp(window, { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(100));
      fireEvent.click(screen.getByRole("button", { name: "Simulate drag collapse" }));
      expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("accepts drags that start in the library's larger separator hit area", async () => {
    renderDock();
    fireEvent.pointerDown(document.body, { button: 0, pointerId: 4 });
    await act(async () => { screen.getByTestId("dock-resize-handle").setAttribute("data-separator", "active"); });
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
  });

  it("does not end a pointer drag when an unrelated key is released", () => {
    vi.useFakeTimers();
    try {
      renderDock();
      fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"), { button: 0, pointerId: 4 });
      fireEvent.keyUp(window, { key: "Control" });
      act(() => vi.advanceTimersByTime(150));
      fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
      expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("keeps the main page outside the resizable overlay and releases the Inbox for dragging", () => {
    useDesktopPrefsStore.setState({ interfaceMotionEnabled: true, inboxDockOpen: true });
    renderDock();
    const content = screen.getByTestId("dock-main-content");
    expect(content).toHaveClass("isolate");
    const inbox = screen.getByTestId("dock-inbox-content");
    expect(screen.getByTestId("dock-layout")).not.toContainElement(content);
    expect(screen.getByTestId("dock-collapsed-spacer")).toHaveClass("h-9");
    vi.spyOn(inbox, "getBoundingClientRect").mockReturnValue({ height: 220 } as DOMRect);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inbox" }));
    expect(content.style.height).toBe("");
    expect(inbox.style.height).toBe("220px");
    expect(inbox.style.contain).toBe("layout paint");
    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    expect(content.style.height).toBe("");
    expect(inbox.style.height).toBe("");
    expect(inbox.style.contain).toBe("");
  });

  it("passes an isolated dock surface configuration while expanded", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    renderDock();

    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-variant", "dock");
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute(
      "data-layout-id",
      "multica_inbox_dock_content_layout",
    );
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-global-shortcut", "false");
    expect(screen.getByRole("button", { name: "Collapse Inbox" })).toBeInTheDocument();
  });

  it("keeps open state but resets local view and selection when the workspace changes", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    const { rerender } = renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Show archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Select issue" }));
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-view", "archived");
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "issue-9");

    rerender(
      <DesktopInboxDockLayout enabled workspaceId="workspace-2">
        <main>Main content</main>
      </DesktopInboxDockLayout>,
    );

    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-view", "inbox");
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "");
  });

  it("stores a drag-to-collapse transition", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    renderDock();

    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag collapse" }));

    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
  });

  it("does not reapply a stored height while a collapsed panel is being dragged open", () => {
    renderDock();
    panelApi.isCollapsed.mockReturnValue(false);
    panelApi.resize.mockClear();

    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));

    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(true);
    expect(panelApi.resize).not.toHaveBeenCalled();
  });

  it("ignores an initial restored layout callback while the dock preference is closed", () => {
    renderDock();

    fireEvent.click(screen.getByRole("button", { name: "Simulate initial restored layout" }));

    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(38);
  });

  it("restores the last expanded height after collapsing", () => {
    useDesktopPrefsStore.setState({ inboxDockOpen: true });
    renderDock();

    fireEvent.pointerDown(screen.getByTestId("dock-resize-handle"));
    fireEvent.click(screen.getByRole("button", { name: "Simulate drag expanded" }));
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(38);
    panelApi.getSize.mockReturnValue({ inPixels: 480, asPercentage: 60 });
    fireEvent.click(screen.getByRole("button", { name: "Finish drag" }));
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(60);

    fireEvent.click(screen.getByRole("button", { name: "Simulate drag collapse" }));
    expect(useDesktopPrefsStore.getState().inboxDockOpen).toBe(false);
    expect(useDesktopPrefsStore.getState().inboxDockSize).toBe(60);

    fireEvent.click(screen.getByRole("button", { name: "Expand Inbox" }));
    expect(panelApi.resize).toHaveBeenLastCalledWith("60%");
  });

  it("discards transient Inbox state when the feature is disabled", () => {
    const { rerender } = renderDock();
    fireEvent.click(screen.getByRole("button", { name: "Show archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Select issue" }));

    rerender(
      <DesktopInboxDockLayout enabled={false} workspaceId="workspace-1">
        <main>Main content</main>
      </DesktopInboxDockLayout>,
    );
    rerender(
      <DesktopInboxDockLayout enabled workspaceId="workspace-1">
        <main>Main content</main>
      </DesktopInboxDockLayout>,
    );

    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-view", "inbox");
    expect(screen.getByTestId("inbox-surface")).toHaveAttribute("data-selected-key", "");
  });
});
