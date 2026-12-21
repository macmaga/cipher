import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from "react";
import type { EntrySummary, VaultStatus } from "../lib/api";
import { useClient } from "../lib/ClientContext";
import type { Filter, SortKey } from "../lib/entries";

export interface VaultState {
  status: VaultStatus | null;
  entries: EntrySummary[];
  selectedId: string | null;
  filter: Filter;
  query: string;
  sort: SortKey;
}

export type VaultAction =
  | { type: "status"; status: VaultStatus }
  | { type: "entries"; entries: EntrySummary[] }
  | { type: "select"; id: string | null }
  | { type: "filter"; filter: Filter }
  | { type: "query"; query: string }
  | { type: "sort"; sort: SortKey }
  | { type: "locked" };

export const initialVaultState: VaultState = {
  status: null,
  entries: [],
  selectedId: null,
  filter: { kind: "all" },
  query: "",
  sort: "name",
};

export function vaultReducer(state: VaultState, action: VaultAction): VaultState {
  switch (action.type) {
    case "status":
      return { ...state, status: action.status };
    case "entries":
      return {
        ...state,
        entries: action.entries,
        selectedId: action.entries.some((e) => e.id === state.selectedId) ? state.selectedId : null,
      };
    case "select":
      return { ...state, selectedId: action.id };
    case "filter":
      return { ...state, filter: action.filter };
    case "query":
      return { ...state, query: action.query };
    case "sort":
      return { ...state, sort: action.sort };
    case "locked":
      return { ...initialVaultState, status: "locked", sort: state.sort };
  }
}

export interface VaultContextValue extends VaultState {
  refreshStatus: () => Promise<void>;
  refreshEntries: () => Promise<void>;
  select: (id: string | null) => void;
  setFilter: (filter: Filter) => void;
  setQuery: (query: string) => void;
  setSort: (sort: SortKey) => void;
  lock: () => Promise<void>;
  handleLocked: () => void;
}

const VaultContext = createContext<VaultContextValue | null>(null);

/** Holds entry summaries only: never an entry password. */
export function VaultProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const [state, dispatch] = useReducer(vaultReducer, initialVaultState);

  const handleLocked = useCallback(() => dispatch({ type: "locked" }), []);
  const refreshStatus = useCallback(async () => {
    dispatch({ type: "status", status: await client.vaultStatus() });
  }, [client]);
  const refreshEntries = useCallback(async () => {
    dispatch({ type: "entries", entries: await client.listEntries() });
  }, [client]);
  const lock = useCallback(async () => {
    await client.lockVault();
    dispatch({ type: "locked" });
  }, [client]);
  const select = useCallback((id: string | null) => dispatch({ type: "select", id }), []);
  const setFilter = useCallback((filter: Filter) => dispatch({ type: "filter", filter }), []);
  const setQuery = useCallback((query: string) => dispatch({ type: "query", query }), []);
  const setSort = useCallback((sort: SortKey) => dispatch({ type: "sort", sort }), []);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void client.onVaultLocked(handleLocked).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [client, handleLocked]);

  const value = useMemo<VaultContextValue>(
    () => ({
      ...state,
      refreshStatus,
      refreshEntries,
      select,
      setFilter,
      setQuery,
      setSort,
      lock,
      handleLocked,
    }),
    [
      state,
      refreshStatus,
      refreshEntries,
      select,
      setFilter,
      setQuery,
      setSort,
      lock,
      handleLocked,
    ],
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

export function useVault(): VaultContextValue {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error("useVault must be used inside VaultProvider");
  return ctx;
}
