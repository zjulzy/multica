import { create } from "zustand";
import { persist } from "zustand/middleware";

type Mode = "single" | "split";
type Layout = { clWidth: number; fileWidth: number; splitPercent: number; mode: Mode; listsVisible: boolean };
type LayoutStore = Layout & {
  setClWidth: (value: number) => void; setFileWidth: (value: number) => void;
  setSplitPercent: (value: number) => void; setMode: (value: Mode) => void;
  setListsVisible: (value: boolean) => void; reset: () => void;
};
const defaults: Layout = { clWidth: 200, fileWidth: 200, splitPercent: 50, mode: "split", listsVisible: true };
const clamp = (value: number, min: number, max: number, fallback: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
export const useP4LayoutStore = create<LayoutStore>()(persist((set) => ({
  ...defaults,
  setClWidth: (value) => set({ clWidth: clamp(value, 100, 500, defaults.clWidth) }),
  setFileWidth: (value) => set({ fileWidth: clamp(value, 100, 500, defaults.fileWidth) }),
  setSplitPercent: (value) => set({ splitPercent: clamp(value, 20, 80, defaults.splitPercent) }),
  setMode: (mode) => set({ mode }),
  setListsVisible: (listsVisible) => set({ listsVisible }),
  reset: () => set(defaults),
}), { name: "multica_p4_layout", version: 1,
  merge: (persisted, current) => {
    const p = persisted as Partial<Layout> | undefined;
    return { ...current, clWidth: clamp(p?.clWidth ?? defaults.clWidth, 100, 500, defaults.clWidth), fileWidth: clamp(p?.fileWidth ?? defaults.fileWidth, 100, 500, defaults.fileWidth), splitPercent: clamp(p?.splitPercent ?? defaults.splitPercent, 20, 80, defaults.splitPercent), mode: p?.mode === "single" ? "single" : "split", listsVisible: typeof p?.listsVisible === "boolean" ? p.listsVisible : true };
  },
}));
