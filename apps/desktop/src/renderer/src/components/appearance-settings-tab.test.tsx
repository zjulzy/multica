import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const translations = {
  preferences: { theme: {
    title: "Theme", system: "System", light: "Light", dark: "Dark",
    graphite_copper: "Graphite Copper", mist_celadon: "Mist Celadon", cream_gold: "Cream Gold",
    sakura_blush: "Sakura Blush", moon_lavender: "Moon Lavender", deep_ocean: "Deep Ocean",
    daisy_garden: "Daisy Garden", hydrangea_rain: "Hydrangea Rain",
    osmanthus_courtyard: "Osmanthus Courtyard", starlit_dream: "Starlit Dream",
  } },
  desktop: {
    tabs: { custom_options: "Custom options" },
    appearance: {
      title: "Appearance",
      single_tab_mode_title: "Single-tab mode",
      single_tab_mode_description: "Use one tab",
      inbox_dock_title: "Bottom inbox panel",
      inbox_dock_description: "Keep Inbox at the bottom",
      lightweight_inbox_title: "Simplified inbox",
      lightweight_inbox_description: "Show a simplified issue preview",
      lightweight_inbox_count_title: "Context replies",
      lightweight_inbox_count_description: "Maximum number of replies",
      agent_hub_title: "Agent status hub",
      agent_hub_description: "Show active agents in the sidebar",
      interface_motion_title: "Interface motion",
      interface_motion_description: "Animate interface interactions",
      sidebar_font_title: "Sidebar text size",
      sidebar_font_description: "Adjust sidebar text",
      sidebar_font_small: "Small",
      sidebar_font_standard: "Standard",
      sidebar_font_large: "Large",
      liwork_title: "LiWork monitor",
      liwork_description: "Show LiWork",
      performance_title: "Performance monitor",
      performance_description: "Show performance",
      pinned_issue_cache_title: "Pinned issue cache",
      pinned_issue_cache_description: "Keep visited pinned issues in memory",
    },
  },
};

vi.mock("@multica/views/i18n", () => ({
  useLocale: () => "en",
  useT: () => ({
    t: (selector: (resources: typeof translations) => string) => selector(translations),
  }),
}));

import { useDesktopPrefsStore } from "@/stores/desktop-prefs-store";
import { AppearanceSettingsTab } from "./appearance-settings-tab";

describe("AppearanceSettingsTab", () => {
  beforeEach(() => {
    useDesktopPrefsStore.setState({
      singleTabMode: false,
      inboxDockEnabled: false,
      inboxDockOpen: false,
      lightweightInboxEnabled: true,
      lightweightInboxReplyLimit: 6,
      agentStatusHubEnabled: true,
      interfaceMotionEnabled: false,
      sidebarFontSize: "standard",
      pinnedIssueCacheEnabled: true,
      performanceMonitorEnabled: true,
      daemonAlertsEnabled: true,
    });
  });

  it("changes the simplified inbox and reply limit independently", () => {
    render(<AppearanceSettingsTab />);
    expect(screen.getByRole("heading", { name: "Custom options" })).toBeInTheDocument();
    const input = screen.getByRole("spinbutton", { name: "Context replies" });
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.blur(input);
    expect(useDesktopPrefsStore.getState().lightweightInboxReplyLimit).toBe(12);
    fireEvent.click(screen.getByRole("switch", { name: "Simplified inbox" }));
    expect(useDesktopPrefsStore.getState().lightweightInboxEnabled).toBe(false);
    expect(input).toBeDisabled();
  });



  it("reflects the persisted Inbox dock preference", () => {
    useDesktopPrefsStore.setState({ inboxDockEnabled: true });

    render(<AppearanceSettingsTab />);

    expect(
      screen.getByRole("switch", { name: "Bottom inbox panel" }),
    ).toBeChecked();
  });

  it("controls the daemon alert preference independently of the performance entry", () => {
    render(<AppearanceSettingsTab />);
    const toggle = screen.getByRole("switch", { name: "Daemon alerts" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(useDesktopPrefsStore.getState().daemonAlertsEnabled).toBe(false);
    expect(useDesktopPrefsStore.getState().performanceMonitorEnabled).toBe(true);
  });

  it("allows hiding the performance entry", () => {
    render(<AppearanceSettingsTab />);
    fireEvent.click(screen.getByRole("switch", { name: "Performance monitor" }));
    expect(useDesktopPrefsStore.getState().performanceMonitorEnabled).toBe(false);
  });

  it("changes sidebar text size without changing the other settings", () => {
    render(<AppearanceSettingsTab />);
    fireEvent.change(screen.getByRole("combobox", { name: "Sidebar text size" }), { target: { value: "large" } });
    expect(useDesktopPrefsStore.getState().sidebarFontSize).toBe("large");
    expect(useDesktopPrefsStore.getState().agentStatusHubEnabled).toBe(true);
  });

  it("toggles only the Inbox dock preference", () => {
    useDesktopPrefsStore.setState({ singleTabMode: true });
    render(<AppearanceSettingsTab />);

    fireEvent.click(screen.getByRole("switch", { name: "Bottom inbox panel" }));

    expect(useDesktopPrefsStore.getState().inboxDockEnabled).toBe(true);
    expect(useDesktopPrefsStore.getState().singleTabMode).toBe(true);
  });

  it("lets the user toggle the agent hub without changing Inbox or single-tab settings", () => {
    useDesktopPrefsStore.setState({ agentStatusHubEnabled: true, inboxDockEnabled: true, singleTabMode: true });
    render(<AppearanceSettingsTab />);
    const toggle = screen.getByRole("switch", { name: "Agent status hub" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(useDesktopPrefsStore.getState().agentStatusHubEnabled).toBe(false);
    expect(useDesktopPrefsStore.getState().inboxDockEnabled).toBe(true);
    expect(useDesktopPrefsStore.getState().singleTabMode).toBe(true);
  });

  it("toggles interface motion independently of the agent hub", () => {
    render(<AppearanceSettingsTab />);
    const toggle = screen.getByRole("switch", { name: "Interface motion" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(useDesktopPrefsStore.getState().interfaceMotionEnabled).toBe(true);
    expect(useDesktopPrefsStore.getState().agentStatusHubEnabled).toBe(true);
  });
});
