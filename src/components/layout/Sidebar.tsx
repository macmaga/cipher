import { useMemo, type ReactNode } from "react";
import { Lock, Star, KeyRound, StickyNote, Tag, Trash2, Layers, Settings } from "lucide-react";
import { t } from "../../i18n";
import { allTags, countByFilter, type Filter } from "../../lib/entries";
import { currentPlatform } from "../../lib/platform";
import { ariaShortcut, shortcutLabel } from "../../lib/shortcuts";
import { useVault } from "../../store/VaultStore";
import styles from "./Sidebar.module.css";

function sameFilter(a: Filter, b: Filter): boolean {
  return a.kind === b.kind && (a.kind !== "tag" || (b.kind === "tag" && a.tag === b.tag));
}

interface SidebarProps {
  onOpenSettings: () => void;
  /** Called after a filter click (Main then gives the focus back to the entry list). */
  onFilterSelected?: () => void;
}

export function Sidebar({ onOpenSettings, onFilterSelected }: SidebarProps) {
  const { entries, filter, setFilter, lock } = useVault();
  const platform = currentPlatform();
  const counts = useMemo(() => countByFilter(entries), [entries]);
  const tags = useMemo(() => allTags(entries), [entries]);
  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      if (e.deletedAt === null) for (const t of e.tags) map.set(t, (map.get(t) ?? 0) + 1);
    }
    return map;
  }, [entries]);
  const tagCount = (tag: string) => tagCounts.get(tag) ?? 0;

  const item = (target: Filter, icon: ReactNode, label: string, count: number) => {
    const active = sameFilter(filter, target);
    return (
      <li key={target.kind === "tag" ? `tag:${target.tag}` : target.kind}>
        <button
          type="button"
          className={styles.item}
          data-active={active}
          aria-current={active ? "true" : undefined}
          onClick={() => {
            setFilter(target);
            onFilterSelected?.();
          }}
        >
          <span className={styles.icon} aria-hidden="true">
            {icon}
          </span>
          <span className={styles.label}>{label}</span>
          <span className={styles.count}>{count}</span>
        </button>
      </li>
    );
  };

  return (
    <nav className={styles.sidebar} aria-label={t.sidebar.label}>
      <div className={styles.scroll}>
        <h2 className={styles.section}>{t.sidebar.library}</h2>
        <ul className={styles.list}>
          {item({ kind: "all" }, <Layers size={16} />, t.sidebar.all, counts.all)}
          {item({ kind: "favorites" }, <Star size={16} />, t.sidebar.favorites, counts.favorites)}
          {item({ kind: "logins" }, <KeyRound size={16} />, t.sidebar.logins, counts.logins)}
          {item({ kind: "notes" }, <StickyNote size={16} />, t.sidebar.notes, counts.notes)}
        </ul>
        {tags.length > 0 ? (
          <>
            <h2 className={styles.section}>{t.sidebar.tags}</h2>
            <ul className={styles.list}>
              {tags.map((tag) => item({ kind: "tag", tag }, <Tag size={16} />, tag, tagCount(tag)))}
            </ul>
          </>
        ) : null}
        <ul className={`${styles.list} ${styles.trash}`}>
          {item({ kind: "trash" }, <Trash2 size={16} />, t.sidebar.trash, counts.trash)}
        </ul>
      </div>
      <div className={styles.footer}>
        <button
          type="button"
          className={styles.item}
          title={shortcutLabel("settings", platform)}
          aria-keyshortcuts={ariaShortcut("settings", platform)}
          onClick={onOpenSettings}
        >
          <span className={styles.icon} aria-hidden="true">
            <Settings size={16} />
          </span>
          <span className={styles.label}>{t.sidebar.settings}</span>
        </button>
        <button
          type="button"
          className={styles.item}
          title={shortcutLabel("lock", platform)}
          aria-keyshortcuts={ariaShortcut("lock", platform)}
          onClick={() => void lock().catch((e: unknown) => console.error("lock failed", e))}
        >
          <span className={styles.icon} aria-hidden="true">
            <Lock size={16} />
          </span>
          <span className={styles.label}>{t.sidebar.lock}</span>
        </button>
      </div>
    </nav>
  );
}
