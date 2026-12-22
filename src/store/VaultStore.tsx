import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useReducer,
  type ReactNode,
} from "react";
import type { EntrySummary, VaultStatus } from "../lib/api";
import { useClient } from "../lib/ClientContext";
import type { Filter, SortKey } from "../lib/entries";

export interface VaultState {
  status: VaultStatus | null;
  entries: EntrySummary[];
  /** False until a load succeeds: an empty `entries` then says nothing about the vault. */
  loaded: boolean;
  selectedId: string | null;
  filter: Filter;
  query: string;
  sort: SortKey;
  /**
   * Set when the master password was changed during this session; shown once on the lock
   * screen (a lock can land right after the change and hide its success message), cleared by
   * the next unlock or once the settings, which show the success, are closed.
   */
  passwordChanged: boolean;
}

export type VaultAction =
  | { type: "status"; status: VaultStatus }
  | { type: "entries"; entries: EntrySummary[] }
  | { type: "select"; id: string | null }
  | { type: "filter"; filter: Filter }
  | { type: "query"; query: string }
  | { type: "sort"; sort: SortKey }
  | { type: "passwordChanged"; changed: boolean }
  | { type: "locked" };

export const initialVaultState: VaultState = {
  status: null,
  entries: [],
  loaded: false,
  selectedId: null,
  filter: { kind: "all" },
  query: "",
  sort: "name",
  passwordChanged: false,
};

export function vaultReducer(state: VaultState, action: VaultAction): VaultState {
  switch (action.type) {
    case "status":
      return {
        ...state,
        status: action.status,
        passwordChanged:
          action.status === "unlocked" && state.status !== "unlocked"
            ? false
            : state.passwordChanged,
      };
    case "entries":
      return {
        ...state,
        entries: action.entries,
        loaded: true,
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
    case "passwordChanged":
      return { ...state, passwordChanged: action.changed };
    case "locked":
      return {
        ...initialVaultState,
        status: "locked",
        sort: state.sort,
        passwordChanged: state.passwordChanged,
      };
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
  /** Records a successful master password change (see `passwordChanged`). */
  markPasswordChanged: () => void;
  /** Its success message was seen: the lock screen does not repeat it. */
  forgetPasswordChanged: () => void;
}

const VaultContext = createContext<VaultContextValue | null>(null);

/** Holds entry summaries only: never an entry password. */
export function VaultProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const [state, dispatch] = useReducer(vaultReducer, initialVaultState);

  // Bumped on every lock: results of calls started before it are discarded.
  const generation = useRef(0);

  const handleLocked = useCallback(() => {
    generation.current += 1;
    dispatch({ type: "locked" });
  }, []);
  const refreshStatus = useCallback(async () => {
    const gen = generation.current;
    const status = await client.vaultStatus();
    if (gen === generation.current) dispatch({ type: "status", status });
  }, [client]);
  const refreshEntries = useCallback(async () => {
    const gen = generation.current;
    const entries = await client.listEntries();
    if (gen === generation.current) dispatch({ type: "entries", entries });
  }, [client]);
  const lock = useCallback(async () => {
    try {
      await client.lockVault();
    } finally {
      handleLocked();
    }
  }, [client, handleLocked]);
  const select = useCallback((id: string | null) => dispatch({ type: "select", id }), []);
  const setFilter = useCallback((filter: Filter) => dispatch({ type: "filter", filter }), []);
  const setQuery = useCallback((query: string) => dispatch({ type: "query", query }), []);
  const setSort = useCallback((sort: SortKey) => dispatch({ type: "sort", sort }), []);
  const markPasswordChanged = useCallback(
    () => dispatch({ type: "passwordChanged", changed: true }),
    [],
  );
  const forgetPasswordChanged = useCallback(
    () => dispatch({ type: "passwordChanged", changed: false }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    client
      .onVaultLocked(handleLocked)
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // No event channel available: the explicit lock() path still clears state.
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
      markPasswordChanged,
      forgetPasswordChanged,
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
      markPasswordChanged,
      forgetPasswordChanged,
    ],
  );

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

export function useVault(): VaultContextValue {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error("useVault must be used inside VaultProvider");
  return ctx;
}
