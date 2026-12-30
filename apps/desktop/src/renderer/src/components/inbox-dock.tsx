import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { prefersReducedMotion } from "@multica/core/appearance";
import { InboxSurface, type InboxSurfaceController } from "@multica/views/inbox";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  usePanelRef,
  type PanelSize,
} from "@multica/ui/components/ui/resizable";
import { useDesktopPrefsStore } from "@/stores/desktop-prefs-store";
import { useT } from "@multica/views/i18n";
import { Bot, GitPullRequest } from "@multica/ui/icons";
import { P4Dock } from "./p4-dock";
import { AgentDock } from "./agent-dock";
import { ChatDockVisibilityProvider } from "@multica/views/chat";
import { useChatDockRequestStore } from "@/stores/chat-dock-request-store";
import { ChatDockSurface } from "./chat-dock-surface";
import { ChatDockTab } from "./chat-dock-tab";
import { dockTabClassName } from "@multica/ui/components/common/dock-tab-styles";
import { useDockAlignment } from "./use-dock-alignment";
import { ScrollRestorationProvider } from "@multica/views/platform";
import { createDockScrollRestoration } from "./dock-scroll-restoration";

const DOCK_COLLAPSED_SIZE = 36;
type InboxView = InboxSurfaceController["view"];

interface DesktopInboxDockLayoutProps {
  children: ReactNode;
  overlays?: ReactNode;
  enabled: boolean;
  workspaceId: string | null;
  workspaceSlug?: string | null;
  openRequest?: { workspaceId: string; key: string } | null;
  agentRequest?: { workspaceId: string; agentId: string } | null;
  onAgentRequestHandled?: (request: { workspaceId: string; agentId: string }) => void;
  onRequestHandled?: (request: { workspaceId: string; key: string }) => void;
  onTemporaryClose?: () => void;
  onChatVisibleChange?: (visible: boolean) => void;
}

function DockInboxSurface({
  open,
  onToggle,
  workspaceId,
  openRequest,
  onRequestHandled,
  dockTabAction,
  dockContentVisible,
  dockContentReplacement,
}: {
  open: boolean;
  onToggle: () => void;
  workspaceId: string;
  openRequest?: { workspaceId: string; key: string } | null;
  onRequestHandled?: (request: { workspaceId: string; key: string }) => void;
  dockTabAction?: ReactNode;
  dockContentVisible: boolean;
  dockContentReplacement?: ReactNode;
}) {
  const [view, setViewState] = useState<InboxView>("inbox");
  const scrollAdapter = useMemo(() => createDockScrollRestoration(), []);
  const [selectedKey, setSelectedKeyState] = useState("");
  const [pinnedSelectionKey, setPinnedSelectionKey] = useState<string | null>(null);
  const [handledRequest, setHandledRequest] = useState<typeof openRequest>(null);
  const pendingRequest = openRequest && openRequest.workspaceId === workspaceId && openRequest !== handledRequest ? openRequest : null;

  useEffect(() => {
    if (!pendingRequest) return;
    setViewState("inbox");
    setSelectedKeyState(pendingRequest.key);
    setPinnedSelectionKey(pendingRequest.key);
    setHandledRequest(pendingRequest);
    onRequestHandled?.(pendingRequest);
  }, [pendingRequest, onRequestHandled]);

  const setSelectedKey = useCallback((key: string) => {
    setSelectedKeyState(key);
    setPinnedSelectionKey((previous) => previous === key ? previous : null);
  }, []);

  const setView = useCallback((nextView: InboxView) => {
    setViewState(nextView);
    setSelectedKey("");
  }, [setSelectedKey]);

  const clearUnresolvedSelection = useCallback(() => {
    setSelectedKey("");
  }, [setSelectedKey]);

  return (
    <ScrollRestorationProvider adapter={scrollAdapter}><InboxSurface
      controller={{
        view: pendingRequest ? "inbox" : view,
        selectedKey: pendingRequest?.key ?? selectedKey,
        setView,
        setSelectedKey,
        onUnresolvedSelection: clearUnresolvedSelection,
      }}
      variant="dock"
      pinnedSelectionKey={pendingRequest?.key ?? pinnedSelectionKey}
      layoutId="multica_inbox_dock_content_layout"
      enableGlobalArchiveShortcut={false}
      contentInert={!open}
      onDockHeaderToggle={onToggle}
      dockTabAction={dockTabAction}
      dockContentVisible={dockContentVisible}
      dockContentReplacement={dockContentReplacement}
    /></ScrollRestorationProvider>
  );
}

export function DesktopInboxDockLayout({
  children,
  overlays,
  enabled,
  workspaceId,
  workspaceSlug,
  openRequest,
  onRequestHandled,
  agentRequest,
  onAgentRequestHandled,
  onTemporaryClose,
  onChatVisibleChange,
}: DesktopInboxDockLayoutProps): ReactElement {
  const persistedDockOpen = useDesktopPrefsStore((state) => state.inboxDockOpen);
  const { t } = useT("agents");
  const [activeTab, setActiveTab] = useState<"inbox" | "agents" | "chat" | "p4">("inbox");
  const chatRequest = useChatDockRequestStore((state) => state.request);
  const [chatLocation, setChatLocation] = useState<{ workspaceSlug: string; path: string; validateSession?: boolean; requestId?: number } | null>(null);
  const pendingChat = !!workspaceSlug && chatRequest?.workspaceSlug === workspaceSlug;
  const chatPath = chatLocation && chatLocation.workspaceSlug === workspaceSlug ? chatLocation.path : `/${encodeURIComponent(workspaceSlug ?? "")}/chat`;
  const changeChatPath = useCallback((path: string, expectedRequestId?: number) => { if (workspaceSlug) setChatLocation((current) => expectedRequestId !== undefined && current?.requestId !== expectedRequestId ? current : { workspaceSlug, path }); }, [workspaceSlug]);
  const markChatValidated = useCallback((path: string, requestId: number) => setChatLocation((current) => current?.path === path && current.requestId === requestId ? { ...current, validateSession: false } : current), []);
  const [selectedAgent, setSelectedAgent] = useState<{ agentId: string } | null>(null);
  const effectiveTab = pendingChat ? "chat" : agentRequest?.workspaceId === workspaceId ? "agents" : openRequest?.workspaceId === workspaceId ? "inbox" : activeTab;
  useEffect(() => {
    if (!chatRequest || !workspaceSlug || chatRequest.workspaceSlug !== workspaceSlug) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || useChatDockRequestStore.getState().request?.id !== chatRequest.id) return;
      const requestUrl = new URL(chatRequest.path, "https://multica.invalid");
      setChatLocation({ workspaceSlug, path: chatRequest.path, validateSession: !!requestUrl.searchParams.get("session"), requestId: chatRequest.id });
      setActiveTab("chat");
      useChatDockRequestStore.getState().consume(chatRequest.id);
    });
    return () => { cancelled = true; };
  }, [chatRequest, workspaceSlug]);
  useEffect(() => { setSelectedAgent(null); }, [workspaceId]);
  useEffect(() => {
    if (agentRequest && agentRequest.workspaceId === workspaceId) {
      setActiveTab("agents");
      setSelectedAgent({ agentId: agentRequest.agentId });
      onAgentRequestHandled?.(agentRequest);
    }
  }, [agentRequest, workspaceId, onAgentRequestHandled]);
  useEffect(() => { if (openRequest && openRequest.workspaceId === workspaceId) setActiveTab("inbox"); }, [openRequest, workspaceId]);
  const inboxDockOpen = onTemporaryClose ? true : persistedDockOpen;
  const inboxDockSize = useDesktopPrefsStore((state) => state.inboxDockSize);
  const setInboxDockOpen = useDesktopPrefsStore((state) => state.setInboxDockOpen);
  const setInboxDockSize = useDesktopPrefsStore((state) => state.setInboxDockSize);
  const motionEnabled = useDesktopPrefsStore((state) => state.interfaceMotionEnabled);
  const [animating, setAnimating] = useState(false);
  const [p4Maximized, setP4Maximized] = useState(false);
  const [motionPhase, setMotionPhase] = useState<"opening" | "closing" | null>(null);
  const [motionStart, setMotionStart] = useState<string | null>(null);
  const [frozenInboxHeight, setFrozenInboxHeight] = useState<number | null>(null);
  const inboxContentRef = useRef<HTMLDivElement>(null);
  const mainContentRef = useRef<HTMLDivElement>(null);
  const dockAlignmentRef = useRef<HTMLDivElement>(null);
  useDockAlignment(mainContentRef, dockAlignmentRef, enabled && !!workspaceId);
  const resizeHandleRef = useRef<HTMLDivElement>(null);
  const animatingRef = useRef(false);
  const animationTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const userResizingRef = useRef(false);
  const restoreClickedHeightRef = useRef(false);
  const resizeGestureRef = useRef<{ kind: "pointer"; id: number } | { kind: "keyboard"; key: string } | null>(null);
  const lastPointerIdRef = useRef<number | null>(null);
  const resizeEndTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopDockMotion = useCallback(() => {
    clearTimeout(animationTimer.current);
    animatingRef.current = false;
    setAnimating(false);
    setMotionPhase(null);
    setMotionStart(null);
    setFrozenInboxHeight(null);
  }, []);
  useEffect(() => {
    const finishResize = () => {
      clearTimeout(resizeEndTimer.current);
      resizeEndTimer.current = setTimeout(() => { userResizingRef.current = false; resizeGestureRef.current = null; }, 100);
    };
    const pointerEnd = (event: PointerEvent) => {
      if (resizeGestureRef.current?.kind === "pointer" && resizeGestureRef.current.id === event.pointerId) finishResize();
    };
    const keyEnd = (event: KeyboardEvent) => {
      if (resizeGestureRef.current?.kind === "keyboard" && resizeGestureRef.current.key === event.key) finishResize();
    };
    const blur = () => { clearTimeout(resizeEndTimer.current); userResizingRef.current = false; resizeGestureRef.current = null; };
    window.addEventListener("pointerup", pointerEnd);
    window.addEventListener("pointercancel", pointerEnd);
    window.addEventListener("keyup", keyEnd);
    window.addEventListener("blur", blur);
    return () => {
      clearTimeout(animationTimer.current);
      clearTimeout(resizeEndTimer.current);
      window.removeEventListener("pointerup", pointerEnd);
      window.removeEventListener("pointercancel", pointerEnd);
      window.removeEventListener("keyup", keyEnd);
      window.removeEventListener("blur", blur);
    };
  }, []);
  const beginUserResize = useCallback((gesture: { kind: "pointer"; id: number } | { kind: "keyboard"; key: string }) => {
    clearTimeout(resizeEndTimer.current);
    userResizingRef.current = true;
    resizeGestureRef.current = gesture;
    stopDockMotion();
  }, [stopDockMotion]);
  useEffect(() => {
    if (!enabled || !workspaceId) return;
    const handle = resizeHandleRef.current;
    if (!handle) return;
    const onPointerDown = (event: PointerEvent) => { if (event.button === 0) lastPointerIdRef.current = event.pointerId; };
    const observer = new MutationObserver(() => {
      if (handle.getAttribute("data-separator") === "active" && lastPointerIdRef.current !== null) beginUserResize({ kind: "pointer", id: lastPointerIdRef.current });
    });
    document.addEventListener("pointerdown", onPointerDown, true);
    observer.observe(handle, { attributes: true, attributeFilter: ["data-separator"] });
    return () => { observer.disconnect(); document.removeEventListener("pointerdown", onPointerDown, true); };
  }, [enabled, workspaceId, beginUserResize]);
  const dockPanelRef = usePanelRef();
  const initialDockSizeRef = useRef(`${inboxDockSize}%`);
  const inboxDockSizeRef = useRef(inboxDockSize);
  inboxDockSizeRef.current = inboxDockSize;
  const p4IsMaximized = p4Maximized && inboxDockOpen && effectiveTab === "p4";
  const wasP4Maximized = useRef(false);
  useEffect(() => {
    if (p4IsMaximized) {
      dockPanelRef.current?.resize("100%");
      wasP4Maximized.current = true;
    } else if (wasP4Maximized.current) {
      wasP4Maximized.current = false;
      if (inboxDockOpen) dockPanelRef.current?.resize(`${inboxDockSizeRef.current}%`);
      if (p4Maximized) setP4Maximized(false);
    }
  }, [dockPanelRef, p4IsMaximized, inboxDockOpen, p4Maximized]);

  useEffect(() => {
    if (!enabled || !workspaceId) return;
    if (inboxDockOpen) {
      if (p4IsMaximized) return;
      const panel = dockPanelRef.current;
      const size = panel?.getSize();
      // The visual height can still be at the collapsed boundary even when
      // the panel library no longer reports its collapsed state. Without
      // restoring the height, the opening animation ends back at the bar.
      if (panel && (restoreClickedHeightRef.current || panel.isCollapsed() || (size && size.inPixels <= DOCK_COLLAPSED_SIZE + 0.5))) {
        panel.expand();
        panel.resize(`${inboxDockSizeRef.current}%`);
      }
      restoreClickedHeightRef.current = false;
    } else {
      dockPanelRef.current?.collapse();
    }
  }, [dockPanelRef, enabled, inboxDockOpen, workspaceId, p4IsMaximized]);

  const handleDockResize = useCallback(
    (size: PanelSize, _id: string | number | undefined, previousSize: PanelSize | undefined) => {
      // react-resizable-panels reports a restored default layout on mount.
      // It is not a user resize and must not reopen a preference that was
      // deliberately persisted as collapsed.
      if (!previousSize || animatingRef.current || !userResizingRef.current) return;
      const nextOpen = size.inPixels > DOCK_COLLAPSED_SIZE + 0.5;
      if (nextOpen !== inboxDockOpen) {
        if (!nextOpen && onTemporaryClose) onTemporaryClose();
        else setInboxDockOpen(nextOpen);
      }
    },
    [inboxDockOpen, onTemporaryClose, setInboxDockOpen],
  );

  const handleLayoutChanged = useCallback(() => {
    if (animatingRef.current) return;
    const size = dockPanelRef.current?.getSize();
    if (size && userResizingRef.current) {
      const nextOpen = size.inPixels > DOCK_COLLAPSED_SIZE + 0.5;
      if (nextOpen !== inboxDockOpen) {
        if (!nextOpen && onTemporaryClose) onTemporaryClose();
        else setInboxDockOpen(nextOpen);
      }
    }
    if (size && userResizingRef.current && size.inPixels > DOCK_COLLAPSED_SIZE && useDesktopPrefsStore.getState().inboxDockOpen) {
      setInboxDockSize(size.asPercentage);
    }
  }, [dockPanelRef, inboxDockOpen, onTemporaryClose, setInboxDockOpen, setInboxDockSize]);

  const toggleDock = () => {
    restoreClickedHeightRef.current = !inboxDockOpen;
    userResizingRef.current = false;
    resizeGestureRef.current = null;
    clearTimeout(resizeEndTimer.current);
    clearTimeout(animationTimer.current);
    if (motionEnabled && !prefersReducedMotion()) {
      const currentTransform = animatingRef.current && inboxContentRef.current
        ? window.getComputedStyle(inboxContentRef.current).transform
        : "";
      setMotionStart(currentTransform && currentTransform !== "none" ? currentTransform : null);
      const inboxHeight = inboxContentRef.current?.getBoundingClientRect().height ?? 0;
      const groupHeight = inboxContentRef.current?.closest('[data-slot="resizable-panel-group"]')?.getBoundingClientRect().height ?? 0;
      if (inboxHeight) setFrozenInboxHeight(Math.max(inboxHeight, groupHeight * inboxDockSizeRef.current / 100));
      animatingRef.current = true;
      setMotionPhase(inboxDockOpen ? "closing" : "opening");
      setAnimating(true);
      animationTimer.current = setTimeout(stopDockMotion, 220);
    } else {
      stopDockMotion();
    }
    if (inboxDockOpen && onTemporaryClose) onTemporaryClose();
    else setInboxDockOpen(!inboxDockOpen);
  };

  const chatVisible = !!enabled && !!workspaceId && !!workspaceSlug && inboxDockOpen && effectiveTab === "chat" && !pendingChat;
  useEffect(() => { onChatVisibleChange?.(chatVisible); return () => onChatVisibleChange?.(false); }, [chatVisible, onChatVisibleChange]);
  return (
    <ChatDockVisibilityProvider value={chatVisible}>
    <div data-slot="dock-region" className="relative flex min-h-0 flex-1 flex-col">
    <div ref={mainContentRef} data-testid="dock-main-content" className="isolate flex min-h-0 flex-1 flex-col">{children}</div>
    {/* Keep page controls below the Dock. Floating controls must also stack above
        the pinned webview, which is a sibling of this entire region. */}
    {overlays}
    {enabled && workspaceId && <>
    <div aria-hidden data-testid="dock-collapsed-spacer" className="h-9 shrink-0" />
    <div ref={dockAlignmentRef} data-testid="dock-alignment" className="pointer-events-none absolute inset-0 z-10 min-h-0">
    <ResizablePanelGroup
      orientation="vertical"
      data-dock-motion={animating && motionEnabled ? "on" : undefined}
      className="h-full min-h-0 [&:has([data-separator=active])_*]:!cursor-row-resize [&:has([data-separator=active])]:!cursor-row-resize"
      onLayoutChanged={handleLayoutChanged}
    >
      <ResizablePanel id="content" defaultSize="62%" minSize={p4IsMaximized ? "0%" : "30%"} />
      <ResizableHandle elementRef={resizeHandleRef} className={p4IsMaximized ? "hidden" : "pointer-events-auto cursor-row-resize"} onPointerDownCapture={(event) => { if (event.button === 0) beginUserResize({ kind: "pointer", id: event.pointerId }); }} onKeyDownCapture={(event) => {
        if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) beginUserResize({ kind: "keyboard", key: event.key });
      }} />
      <ResizablePanel
        id="inbox-dock"
        className={animating && frozenInboxHeight ? "pointer-events-auto h-full !overflow-visible bg-transparent" : "pointer-events-auto h-full !overflow-hidden bg-background"}
        panelRef={dockPanelRef}
        defaultSize={initialDockSizeRef.current}
        minSize={DOCK_COLLAPSED_SIZE}
        maxSize={p4IsMaximized ? "100%" : "70%"}
        collapsedSize={DOCK_COLLAPSED_SIZE}
        collapsible
        onResize={handleDockResize}
      >
        <div ref={inboxContentRef} data-testid="dock-inbox-content" data-dock-motion-phase={frozenInboxHeight ? motionPhase ?? undefined : undefined} className="relative h-full bg-background" style={frozenInboxHeight ? { height: frozenInboxHeight, flex: "none", contain: "layout paint", position: "absolute", bottom: 0, left: 0, right: 0, ...(motionStart ? { "--dock-motion-start": motionStart } : {}) } as CSSProperties : undefined}>
        <DockInboxSurface
          key={workspaceId}
          workspaceId={workspaceId}
          openRequest={openRequest}
          onRequestHandled={onRequestHandled}
          open={inboxDockOpen && effectiveTab === "inbox"}
          dockContentVisible={effectiveTab === "inbox" && (inboxDockOpen || animating)}
          dockContentReplacement={(inboxDockOpen || animating) && effectiveTab === "p4" ? <div inert={!inboxDockOpen || undefined} aria-hidden={!inboxDockOpen || undefined} className="flex min-h-0 min-w-0 flex-1 bg-background"><P4Dock workspaceId={workspaceId} maximized={p4IsMaximized} onToggleMaximize={() => { stopDockMotion(); userResizingRef.current = false; setP4Maximized((current) => !current); }} /></div> : (inboxDockOpen || animating) && effectiveTab === "agents" ? <div inert={!inboxDockOpen || undefined} aria-hidden={!inboxDockOpen || undefined} className="min-h-0 flex-1 bg-background"><AgentDock key={workspaceId} workspaceId={workspaceId} requestedAgent={agentRequest?.workspaceId === workspaceId ? agentRequest : selectedAgent} /></div> : (inboxDockOpen || animating) && effectiveTab === "chat" && workspaceSlug ? <div inert={!chatVisible || undefined} aria-hidden={!chatVisible || undefined} className="flex min-h-0 flex-1 bg-background"><ChatDockSurface key={workspaceSlug} workspaceId={workspaceId} workspaceSlug={workspaceSlug} path={chatPath} onPathChange={changeChatPath} visible={chatVisible} validateSession={chatLocation?.workspaceSlug === workspaceSlug && !!chatLocation.validateSession} validationId={chatLocation?.requestId} onValidated={markChatValidated} /></div> : null}
          dockTabAction={<><button type="button" aria-expanded={inboxDockOpen && effectiveTab === "agents"} onClick={() => {
            if (inboxDockOpen && effectiveTab === "agents") {
              toggleDock();
            } else { setActiveTab("agents"); if (!inboxDockOpen) toggleDock(); }
          }} className={dockTabClassName(inboxDockOpen && effectiveTab === "agents")}><Bot aria-hidden className="size-4" /><span className="text-body font-semibold">{t(($) => $.dock.title)}</span></button><ChatDockTab workspaceId={workspaceId} selected={inboxDockOpen && effectiveTab === "chat"} visible={chatVisible && !chatLocation?.validateSession} onClick={() => {
            if (inboxDockOpen && effectiveTab === "chat") toggleDock();
            else { setActiveTab("chat"); if (!inboxDockOpen) toggleDock(); }
          }} /><button type="button" aria-expanded={inboxDockOpen && effectiveTab === "p4"} onClick={() => { if (inboxDockOpen && effectiveTab === "p4") toggleDock(); else { setActiveTab("p4"); if (!inboxDockOpen) toggleDock(); } }} className={dockTabClassName(inboxDockOpen && effectiveTab === "p4")}><GitPullRequest aria-hidden className="size-4" /><span className="text-body font-semibold">P4</span></button></>}
          onToggle={() => {
            if (inboxDockOpen && effectiveTab !== "inbox") { setActiveTab("inbox"); return; }
            toggleDock();
          }}
        />
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
    </div>
    </>}
    </div>
    </ChatDockVisibilityProvider>
  );
}
