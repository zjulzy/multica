"use client";

import { createContext, useContext, type ReactNode } from "react";

const PersistentPinsContext = createContext<boolean | null>(null);

export function PersistentPinsProvider({ children, dockEnabled = false }: { children: ReactNode; dockEnabled?: boolean }) {
  return <PersistentPinsContext.Provider value={dockEnabled}>{children}</PersistentPinsContext.Provider>;
}

export function usePersistentPins() {
  return useContext(PersistentPinsContext) !== null;
}

export function useInboxDockEnabled() {
  return useContext(PersistentPinsContext) === true;
}
