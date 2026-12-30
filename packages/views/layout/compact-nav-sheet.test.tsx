import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { fireEvent, screen } from "@testing-library/react";
import { CompactNavSheet } from "./compact-nav-sheet";
import { PersistentPinsProvider } from "./persistent-pins-context";

const state = vi.hoisted(() => ({
  pathname: "/acme/issues",
  isCompact: true,
  openMobile: false,
  setOpenMobile: vi.fn(),
  hasPanel: true,
  space: "work",
}));

vi.mock("../navigation", () => ({
  useNavigation: () => ({ pathname: state.pathname }),
}));
vi.mock("@multica/ui/components/ui/sidebar", () => ({
  useSidebar: () => ({
    isCompact: state.isCompact,
    openMobile: state.openMobile,
    setOpenMobile: state.setOpenMobile,
  }),
}));
vi.mock("./app-rail", () => ({
  AppRail: ({ bottomSlot, footerSlot, showLabels }: { bottomSlot?: React.ReactNode; footerSlot?: React.ReactNode; showLabels?: boolean }) => (
    <nav data-testid="rail" data-show-labels={String(!!showLabels)}>{bottomSlot}{footerSlot}</nav>
  ),
}));
vi.mock("./space-panel", async () => {
  const { useContext } = await import("react");
  const { PanelScrollFadeContext } = await import("./panel-nav");
  return {
    SpacePanelContent: ({ space }: { space: string | null }) => (
      <div data-testid={`panel-${space}`} data-fade={String(useContext(PanelScrollFadeContext))} />
    ),
  };
});
vi.mock("./app-shell-context", () => ({
  useAppShell: () => ({ space: state.space, hasPanel: state.hasPanel }),
}));
vi.mock("./panels/shared-pinned-section", () => ({ SharedPinnedSection: () => <div data-testid="shared-pins" /> }));

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  state.pathname = "/acme/issues";
  state.isCompact = true;
  state.openMobile = false;
  state.hasPanel = true;
  state.space = "work";
  state.setOpenMobile.mockClear();
});

// The sheet covers the page on a phone: a tap that navigates but leaves it
// open renders the destination underneath and reads as a dead tap.
describe("CompactNavSheet dismissal", () => {
  it("dismisses the sheet once the route changes", () => {
    const { rerender } = renderWithI18n(<CompactNavSheet />);
    state.setOpenMobile.mockClear();

    state.pathname = "/acme/inbox";
    rerender(<CompactNavSheet />);
    expect(state.setOpenMobile).toHaveBeenCalledWith(false);
  });

  it("does not re-dismiss while the route holds still", () => {
    const { rerender } = renderWithI18n(<CompactNavSheet />);
    state.setOpenMobile.mockClear();

    rerender(<CompactNavSheet />);
    expect(state.setOpenMobile).not.toHaveBeenCalled();
  });
});

describe("CompactNavSheet content", () => {
  it("does not show pins from settings", () => {
    state.openMobile = true;
    state.hasPanel = false;
    state.space = "settings";
    renderWithI18n(<PersistentPinsProvider><CompactNavSheet /></PersistentPinsProvider>);
    expect(screen.queryByTestId("shared-pins")).not.toBeInTheDocument();
  });
  it("shows pins in the compact sheet on pages without their own panel", () => {
    state.openMobile = true;
    state.hasPanel = false;
    renderWithI18n(<PersistentPinsProvider><CompactNavSheet /></PersistentPinsProvider>);
    expect(screen.getByTestId("shared-pins")).toBeInTheDocument();
  });
  it("closes the sheet when an agent hub action opens the dock without changing the route", () => {
    state.openMobile = true;
    const openDock = vi.fn();
    renderWithI18n(<CompactNavSheet bottomSlot={<button onClick={openDock}>Agent</button>} />);
    state.setOpenMobile.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    expect(openDock).toHaveBeenCalledOnce();
    expect(state.setOpenMobile).toHaveBeenCalledWith(false);
  });
  it("holds the rail with visible labels and the current space's panel", () => {
    state.openMobile = true;
    const { getByTestId } = renderWithI18n(<CompactNavSheet />);
    expect(getByTestId("rail")).toHaveAttribute("data-show-labels", "true");
    expect(getByTestId("panel-work")).toBeInTheDocument();
  });

  it("forwards railFooterSlot into the embedded AppRail", () => {
    state.openMobile = true;
    const { getByTestId } = renderWithI18n(
      <CompactNavSheet railFooterSlot={<button type="button" data-testid="drawer-footer-slot" />} />,
    );
    expect(getByTestId("drawer-footer-slot")).toBeInTheDocument();
  });

  it("renders nothing above the compact breakpoint", () => {
    state.isCompact = false;
    state.openMobile = true;
    const { queryByTestId } = renderWithI18n(<CompactNavSheet />);
    expect(queryByTestId("rail")).toBeNull();
  });

  // Some Android WebViews paint the scroll-fade mask as a black block over
  // the panel rows, so touch screens drop it inside the sheet.
  it.each([
    { pointer: "coarse", fade: "false" },
    { pointer: "fine", fade: "true" },
  ])("sets the panel scroll fade to $fade on a $pointer pointer", ({ pointer, fade }) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === `(pointer: ${pointer})`,
    }));
    state.openMobile = true;
    const { getByTestId } = renderWithI18n(<CompactNavSheet />);
    expect(getByTestId("panel-work")).toHaveAttribute("data-fade", fade);
  });
});
