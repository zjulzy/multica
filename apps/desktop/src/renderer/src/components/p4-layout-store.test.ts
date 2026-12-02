import { beforeEach, describe, expect, it } from "vitest";
import { useP4LayoutStore } from "./p4-layout-store";

describe("P4 layout preferences", () => {
  beforeEach(() => { localStorage.clear(); useP4LayoutStore.getState().reset(); });
  it("remembers the individual widths and clamps invalid changes", () => {
    const state = useP4LayoutStore.getState();
    state.setClWidth(310); state.setFileWidth(260); state.setSplitPercent(62); state.setMode("single");
    const saved = JSON.parse(localStorage.getItem("multica_p4_layout")!);
    expect(saved.state).toMatchObject({ clWidth: 310, fileWidth: 260, splitPercent: 62, mode: "single" });
    state.setClWidth(-10); state.setFileWidth(Number.NaN); state.setSplitPercent(200);
    expect(useP4LayoutStore.getState()).toMatchObject({ clWidth: 100, fileWidth: 200, splitPercent: 80 });
  });
});
