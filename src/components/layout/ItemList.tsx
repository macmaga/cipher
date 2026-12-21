import { useEffect, useMemo, useRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Plus, Search, SearchX, Trash2, Inbox, Wand2 } from "lucide-react";
import { t } from "../../i18n";
import { filterEntries, searchEntries, sortEntries, type SortKey } from "../../lib/entries";
import { currentPlatform } from "../../lib/platform";
import { ariaShortcut, shortcutLabel } from "../../lib/shortcuts";
import { useVault } from "../../store/VaultStore";
import { EmptyState } from "../ui/EmptyState";
import { Avatar } from "./Avatar";
import styles from "./ItemList.module.css";

const STAGGER_S = 0.02;
const STAGGER_MAX_ITEMS = 20;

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
  const { entries, filter, query, sort, selectedId, select, setQuery, setSort } = useVault();
  const reduced = useReducedMotion();
  const optionRefs = useRef(new Map<string, HTMLElement>());

  const visible = useMemo(
    () => sortEntries(searchEntries(filterEntries(entries, filter), query), sort),
    [entries, filter, query, sort],
  );

  useEffect(() => {
    if (selectedId) optionRefs.current.get(selectedId)?.scrollIntoView?.({ block: "nearest" });
  }, [selectedId]);

  // A filter or search change can hide the selected entry: fall back to the first visible one.
  const selectedVisible = selectedId !== null && visible.some((e) => e.id === selectedId);
  useEffect(() => {
    if (selectedId !== null && !selectedVisible) select(visible[0]?.id ?? null);
  }, [selectedId, selectedVisible, visible, select]);

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (visible.length === 0) return;
    if (event.key === "Home" || event.key === "End") {
      select(visible[event.key === "Home" ? 0 : visible.length - 1].id);
      return;
    }
    const index = visible.findIndex((e) => e.id === selectedId);
    const next =
      event.key === "ArrowDown"
        ? Math.min(index + 1, visible.length - 1)
        : index < 0
          ? 0
          : Math.max(index - 1, 0);
    select(visible[next].id);
  }

  let empty: { icon: ReactNode; title: string; hint?: string } | null = null;
  if (visible.length === 0) {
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
      ) : (
        <ul
          className={styles.list}
          ref={listRef}
          role="listbox"
          // Copy and trash shortcuts act only from here or the detail, not from the toolbar.
          data-shortcut-scope="entries"
          tabIndex={0}
          aria-label={t.list.label}
          aria-activedescendant={selectedVisible ? `entry-${selectedId}` : undefined}
          onKeyDown={onKeyDown}
        >
          {visible.map((entry, i) => {
            const selected = selectedVisible && entry.id === selectedId;
            const title = entry.title.trim() === "" ? t.list.untitled : entry.title;
            return (
              <motion.li
                key={entry.id}
                id={`entry-${entry.id}`}
                role="option"
                aria-selected={selected}
                data-title={entry.title}
                data-selected={selected}
                className={styles.row}
                ref={(node: HTMLLIElement | null) => {
                  if (node) optionRefs.current.set(entry.id, node);
                  else optionRefs.current.delete(entry.id);
                }}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.18,
                  delay: Math.min(i, STAGGER_MAX_ITEMS) * STAGGER_S,
                }}
                onClick={() => select(entry.id)}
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
              </motion.li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
