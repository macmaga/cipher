import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { Plus, Search, SearchX, Trash2, Inbox, Wand2 } from "lucide-react";
import { t } from "../../i18n";
import type { EntrySummary } from "../../lib/api";
import { filterEntries, searchEntries, sortEntries, type SortKey } from "../../lib/entries";
import { currentPlatform } from "../../lib/platform";
import { ariaShortcut, shortcutLabel } from "../../lib/shortcuts";
import { useVault } from "../../store/VaultStore";
import { EmptyState } from "../ui/EmptyState";
import { Avatar } from "./Avatar";
import styles from "./ItemList.module.css";

/** Every row has this height (px, see `.row`), so that only the rows in view are drawn. */
const ROW_HEIGHT = 45;
/** Rows drawn above and below the visible ones. */
const OVERSCAN = 8;
/** Used while the list has no size yet (first render, tests). */
const DEFAULT_HEIGHT = 800;
/** The rows slide in one after the other, only when a view appears, not while scrolling. */
const ENTRANCE_MS = 600;

interface RowProps {
  entry: EntrySummary;
  index: number;
  count: number;
  selected: boolean;
  onSelect: (id: string) => void;
}

const Row = memo(function Row({ entry, index, count, selected, onSelect }: RowProps) {
  const title = entry.title.trim() === "" ? t.list.untitled : entry.title;
  return (
    <li
      id={`entry-${entry.id}`}
      role="option"
      aria-selected={selected}
      aria-setsize={count}
      aria-posinset={index + 1}
      data-title={entry.title}
      data-selected={selected}
      className={styles.row}
      style={{ height: ROW_HEIGHT, animationDelay: `${index * 20}ms` }}
      onClick={() => onSelect(entry.id)}
    >
      <Avatar title={entry.title} />
      <span className={styles.text}>
        <span className={styles.truncate} title={title}>
          {title}
        </span>
        {entry.username ? (
          <span className={`${styles.truncate} ${styles.sub}`}>{entry.username}</span>
        ) : null}
      </span>
    </li>
  );
});

interface ItemListProps {
  onCreate: () => void;
  /** Opens the password generator sheet (wand button next to +). */
  onOpenGenerator?: () => void;
  /** The search field, focused by the Cmd/Ctrl+F shortcut. */
  searchRef?: Ref<HTMLInputElement>;
  /** The entry listbox (absent while the list is empty): Main moves the focus back to it. */
  listRef?: Ref<HTMLUListElement>;
}

export function ItemList({ onCreate, onOpenGenerator, searchRef, listRef }: ItemListProps) {
  const platform = currentPlatform();
  const { entries, loaded, filter, query, sort, selectedId, select, setQuery, setSort } =
    useVault();
  const scroller = useRef<HTMLUListElement>(null);
  const [firstInView, setFirstInView] = useState(0);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);

  const visible = useMemo(
    () => sortEntries(searchEntries(filterEntries(entries, filter), query), sort),
    [entries, filter, query, sort],
  );

  // A filter or search change can hide the selected entry: fall back to the first visible one.
  const selectedIndex = visible.findIndex((e) => e.id === selectedId);
  const selectedVisible = selectedIndex >= 0;
  useEffect(() => {
    if (selectedId !== null && !selectedVisible) select(visible[0]?.id ?? null);
  }, [selectedId, selectedVisible, visible, select]);

  const start = Math.max(0, Math.min(firstInView, visible.length - 1) - OVERSCAN);
  const end = Math.min(visible.length, firstInView + Math.ceil(height / ROW_HEIGHT) + OVERSCAN);

  const readScroll = useCallback(() => {
    const list = scroller.current;
    if (list) setFirstInView(Math.floor(list.scrollTop / ROW_HEIGHT));
  }, []);

  // Keep the selected row in view. Before the paint: its row may not be drawn yet.
  useLayoutEffect(() => {
    const list = scroller.current;
    if (list === null || selectedIndex < 0) return;
    const top = selectedIndex * ROW_HEIGHT;
    const viewport = list.clientHeight || DEFAULT_HEIGHT;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_HEIGHT > list.scrollTop + viewport)
      list.scrollTop = top + ROW_HEIGHT - viewport;
    readScroll();
  }, [selectedIndex, readScroll]);

  const hasRows = visible.length > 0;
  useImperativeHandle<HTMLUListElement | null, HTMLUListElement | null>(
    listRef,
    () => (hasRows ? scroller.current : null),
    [hasRows],
  );
  useEffect(() => {
    const list = scroller.current;
    if (!hasRows || list === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setHeight(list.clientHeight || DEFAULT_HEIGHT);
      readScroll();
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [hasRows, readScroll]);

  const view = `${loaded} ${filter.kind} ${filter.kind === "tag" ? filter.tag : ""}`;
  const [enteredView, setEnteredView] = useState<string | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setEnteredView(view), ENTRANCE_MS);
    return () => clearTimeout(id);
  }, [view]);

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (visible.length === 0) return;
    if (event.key === "Home" || event.key === "End") {
      select(visible[event.key === "Home" ? 0 : visible.length - 1].id);
      return;
    }
    const index = selectedIndex;
    const next =
      event.key === "ArrowDown"
        ? Math.min(index + 1, visible.length - 1)
        : index < 0
          ? 0
          : Math.max(index - 1, 0);
    select(visible[next].id);
  }

  let empty: { icon: ReactNode; title: string; hint?: string } | null = null;
  if (visible.length === 0 && loaded) {
    if (query.trim() !== "") {
      empty = {
        icon: <SearchX size={32} />,
        title: t.list.noResults,
        hint: t.list.noResultsHint,
      };
    } else if (filter.kind === "trash") {
      empty = { icon: <Trash2 size={32} />, title: t.list.trashEmpty };
    } else {
      empty = { icon: <Inbox size={32} />, title: t.list.empty, hint: t.list.emptyHint };
    }
  }

  return (
    <section className={styles.pane} aria-label={t.list.label}>
      <div className={styles.toolbar}>
        <div className={styles.search}>
          <Search size={14} className={styles.searchIcon} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            aria-keyshortcuts={ariaShortcut("search", platform)}
            className={styles.searchInput}
            aria-label={t.list.search}
            placeholder={t.list.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {onOpenGenerator ? (
          <button
            type="button"
            className={styles.add}
            aria-label={t.generator.open}
            title={`${t.generator.open} (${shortcutLabel("generator", platform)})`}
            aria-keyshortcuts={ariaShortcut("generator", platform)}
            onClick={onOpenGenerator}
          >
            <Wand2 size={16} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className={styles.add}
          aria-label={t.list.create}
          title={`${t.list.create} (${shortcutLabel("newEntry", platform)})`}
          aria-keyshortcuts={ariaShortcut("newEntry", platform)}
          onClick={onCreate}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.sortRow}>
        <select
          className={styles.sort}
          aria-label={t.list.sortBy}
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
        >
          <option value="name">{t.list.sortName}</option>
          <option value="updated">{t.list.sortUpdated}</option>
        </select>
      </div>
      {empty ? (
        <EmptyState icon={empty.icon} title={empty.title} hint={empty.hint} />
      ) : !hasRows ? (
        // Nothing loaded yet: an empty message would be wrong.
        <div className={styles.list} />
      ) : (
        <ul
          className={styles.list}
          ref={scroller}
          role="listbox"
          // Copy and trash shortcuts act only from here or the detail, not from the toolbar.
          data-shortcut-scope="entries"
          data-entering={enteredView !== view}
          tabIndex={0}
          aria-label={t.list.label}
          // Only a drawn row can be named.
          aria-activedescendant={
            selectedIndex >= start && selectedIndex < end ? `entry-${selectedId}` : undefined
          }
          onKeyDown={onKeyDown}
          onScroll={readScroll}
        >
          <li role="presentation" style={{ height: start * ROW_HEIGHT }} />
          {visible.slice(start, end).map((entry, i) => (
            <Row
              key={entry.id}
              entry={entry}
              index={start + i}
              count={visible.length}
              selected={entry.id === selectedId}
              onSelect={select}
            />
          ))}
          <li role="presentation" style={{ height: (visible.length - end) * ROW_HEIGHT }} />
        </ul>
      )}
    </section>
  );
}
