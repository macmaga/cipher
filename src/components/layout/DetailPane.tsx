import { Copy, ExternalLink, KeyRound, Star, Trash2, Undo2 } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { format, intlLocale, t } from "../../i18n";
import type { CopyField, EntryDetail } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { useVault } from "../../store/VaultStore";
import { PasswordField } from "../vault/PasswordField";
import { Button } from "../ui/Button";
import { Card, CardRow } from "../ui/Card";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { EmptyState } from "../ui/EmptyState";
import { useToast } from "../ui/Toast";
import { hasCredentials, isHttpUrl } from "../../lib/url";
import { Avatar } from "./Avatar";
import styles from "./DetailPane.module.css";

const formatDate = (ms: number) =>
  new Intl.DateTimeFormat(intlLocale(), { dateStyle: "long", timeStyle: "short" }).format(ms);

function RowButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={styles.rowButton}
      aria-label={label}
      // Not `disabled`: a focused button that becomes disabled loses keyboard focus. The
      // in-flight guard in run() already ignores clicks while an action is running.
      aria-disabled={disabled || undefined}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

type Confirm = "trash" | "delete" | "emptyTrash" | "openSite" | null;

export interface DetailPaneHandle {
  /** Copies a field of the selected login (shortcut); false when there is nothing to copy. */
  copy: (field: CopyField) => boolean;
  /**
   * Moves the selected entry to the trash, or in the trash asks the existing permanent-delete
   * confirmation (shortcut); false without a selection.
   */
  trash: () => boolean;
}

interface DetailPaneProps {
  onEdit: (entry: EntryDetail) => void;
  /** The shown entry left the current view, and its buttons with it: the focus must go elsewhere. */
  onEntryGone?: () => void;
  /** Imperative API for the global keyboard shortcuts (same code paths as the buttons). */
  ref?: Ref<DetailPaneHandle>;
}

export function DetailPane({ onEdit, onEntryGone, ref }: DetailPaneProps) {
  const client = useClient();
  const toast = useToast();
  const { entries, selectedId, filter, select, refreshEntries } = useVault();
  const [loaded, setLoaded] = useState<EntryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  // One entry action at a time: a double click must not duplicate (or trash) twice.
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  // Reset per-selection state during render (no effect needed).
  const [prevId, setPrevId] = useState(selectedId);
  if (prevId !== selectedId) {
    setPrevId(selectedId);
    setConfirm(null);
    setError(null);
    if (selectedId === null) setLoaded(null);
  }

  // Reload when the selection or the selected summary changes (edit, trash, restore).
  const stamp = entries.find((e) => e.id === selectedId);
  const version = stamp ? `${stamp.updatedAt}:${stamp.deletedAt ?? ""}` : "";
  useEffect(() => {
    if (selectedId === null) return;
    let stale = false;
    client
      .getEntry(selectedId)
      .then((d) => {
        if (!stale) {
          setLoaded(d);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!stale) setError(errorMessage(e));
      });
    return () => {
      stale = true;
    };
  }, [client, selectedId, version]);

  const trashCount = entries.filter((e) => e.deletedAt !== null).length;
  const inTrash = filter.kind === "trash";
  const detail = loaded !== null && loaded.id === selectedId ? loaded : null;

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  // The secret is read and written to the clipboard by Rust: only the delay comes back.
  const copy = (field: CopyField) =>
    run(async () => {
      if (!detail) return;
      const { clearAfterSeconds } = await client.copyEntryField(detail.id, field);
      toast.show(format(t.toast.copied, { seconds: clearAfterSeconds }));
    });
  const openSite = () =>
    run(async () => {
      if (!detail) return;
      await client.openEntryUrl(detail.id);
    });

  const trash = () =>
    run(async () => {
      setConfirm(null);
      if (!detail) return;
      await client.trashEntry(detail.id);
      select(null);
      await refreshEntries();
      onEntryGone?.();
    });
  const restore = () =>
    run(async () => {
      if (!detail) return;
      await client.restoreEntry(detail.id);
      select(null);
      await refreshEntries();
      onEntryGone?.();
    });
  const duplicate = () =>
    run(async () => {
      if (!detail) return;
      const copy = await client.duplicateEntry(detail.id);
      await refreshEntries();
      select(copy.id);
    });
  const deleteForever = () =>
    run(async () => {
      setConfirm(null);
      if (!detail) return;
      await client.deleteEntry(detail.id);
      select(null);
      await refreshEntries();
      onEntryGone?.();
    });
  const emptyTrash = () =>
    run(async () => {
      setConfirm(null);
      await client.emptyTrash();
      select(null);
      await refreshEntries();
      onEntryGone?.();
    });

  useImperativeHandle(ref, () => ({
    copy(field) {
      if (detail === null || detail.kind !== "login") return false;
      if (field === "password" ? !detail.hasPassword : !detail.username) return false;
      void copy(field);
      return true;
    },
    trash() {
      if (detail === null) return false;
      setConfirm(detail.deletedAt !== null ? "delete" : "trash");
      return true;
    },
  }));

  const trashBar = inTrash ? (
    <div className={styles.trashBar}>
      <Button
        variant="danger"
        disabled={trashCount === 0 || busy}
        onClick={() => setConfirm("emptyTrash")}
      >
        {t.detail.emptyTrash}
      </Button>
    </div>
  ) : null;

  const dialogs = (
    <>
      <ConfirmDialog
        open={confirm === "openSite"}
        title={t.detail.openSiteTitle}
        message={format(t.detail.openSiteMessage, { warning: t.url.credentialsWarning })}
        confirmLabel={t.detail.openSiteAnyway}
        onConfirm={() => {
          setConfirm(null);
          void openSite();
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "trash" && detail !== null}
        title={format(t.detail.trashTitle, { title: detail?.title ?? "" })}
        message={t.detail.trashMessage}
        confirmLabel={t.detail.trash}
        onConfirm={() => void trash()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title={t.detail.deleteTitle}
        message={t.detail.deleteMessage}
        confirmLabel={t.detail.deleteForever}
        danger
        onConfirm={() => void deleteForever()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "emptyTrash"}
        title={t.detail.emptyTrashTitle}
        message={t.detail.emptyTrashMessage}
        confirmLabel={t.detail.emptyTrash}
        danger
        onConfirm={() => void emptyTrash()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );

  if (selectedId === null || detail === null) {
    return (
      <section
        className={styles.pane}
        aria-label={t.detail.label}
        data-shortcut-scope="entries"
        tabIndex={-1}
      >
        {trashBar}
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        <div className={styles.emptyWrap}>
          {selectedId === null ? (
            <EmptyState
              icon={<KeyRound size={32} />}
              title={t.detail.none}
              hint={t.detail.noneHint}
            />
          ) : error === null ? (
            <p className={styles.loading}>{t.detail.loading}</p>
          ) : null}
        </div>
        {dialogs}
      </section>
    );
  }

  const trashed = detail.deletedAt !== null;
  return (
    <section
      className={styles.pane}
      aria-label={t.detail.label}
      data-shortcut-scope="entries"
      tabIndex={-1}
    >
      {trashBar}
      <div className={styles.scroll}>
        <header className={styles.header}>
          <Avatar title={detail.title} size={64} />
          <div className={styles.headText}>
            <h2 className={styles.title}>{detail.title}</h2>
            {detail.favorite ? (
              <span className={styles.favorite}>
                <Star size={13} fill="currentColor" aria-hidden="true" />
                {t.detail.favorite}
              </span>
            ) : null}
          </div>
        </header>

        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}

        {detail.kind === "login" ? (
          <>
            <Card>
              <CardRow
                label={t.detail.website}
                breakAnywhere
                actions={
                  isHttpUrl(detail.url) ? (
                    <RowButton
                      label={t.detail.openSite}
                      disabled={busy}
                      onClick={() =>
                        hasCredentials(detail.url) ? setConfirm("openSite") : void openSite()
                      }
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                    </RowButton>
                  ) : null
                }
              >
                {detail.url ?? "—"}
              </CardRow>
              {hasCredentials(detail.url) ? (
                <p role="note" className={styles.urlWarning}>
                  {t.url.credentialsWarning}
                </p>
              ) : null}
              <CardRow
                label={t.detail.username}
                breakAnywhere
                actions={
                  detail.username ? (
                    <RowButton
                      label={t.detail.copyUsername}
                      disabled={busy}
                      onClick={() => void copy("username")}
                    >
                      <Copy size={14} aria-hidden="true" />
                    </RowButton>
                  ) : null
                }
              >
                {detail.username ?? "—"}
              </CardRow>
              <CardRow
                label={t.detail.password}
                actions={
                  detail.hasPassword ? (
                    <RowButton
                      label={t.detail.copyPassword}
                      disabled={busy}
                      onClick={() => void copy("password")}
                    >
                      <Copy size={14} aria-hidden="true" />
                    </RowButton>
                  ) : null
                }
              >
                {detail.hasPassword ? (
                  // Keyed by version too: an edit that changes the password drops a revealed value.
                  <PasswordField key={`${detail.id}:${detail.updatedAt}`} entryId={detail.id} />
                ) : (
                  "—"
                )}
              </CardRow>
            </Card>
            {detail.notes ? (
              <Card>
                <CardRow label={t.detail.notes}>
                  <span className={styles.multiline}>{detail.notes}</span>
                </CardRow>
              </Card>
            ) : null}
          </>
        ) : (
          <Card>
            <CardRow label={t.detail.text}>
              <span className={styles.multiline}>{detail.text}</span>
            </CardRow>
          </Card>
        )}

        {detail.tags.length > 0 ? (
          <Card>
            <CardRow label={t.detail.tags}>
              <span className={styles.tags}>
                {detail.tags.map((t) => (
                  <span key={t} className={styles.tag}>
                    {t}
                  </span>
                ))}
              </span>
            </CardRow>
          </Card>
        ) : null}

        <Card>
          <CardRow label={t.detail.created}>{formatDate(detail.createdAt)}</CardRow>
          <CardRow label={t.detail.updated}>{formatDate(detail.updatedAt)}</CardRow>
        </Card>

        {detail.passwordHistory.length > 0 ? (
          <section aria-label={t.detail.history}>
            <h3 className={styles.section}>{t.detail.history}</h3>
            <Card>
              {detail.passwordHistory.map((h, i) => (
                <CardRow key={`${h.changedAt}-${i}`} label={t.detail.historyLabel}>
                  {formatDate(h.changedAt)}
                </CardRow>
              ))}
            </Card>
          </section>
        ) : null}
      </div>
      <div className={styles.actions}>
        {trashed ? (
          <>
            <Button variant="secondary" disabled={busy} onClick={() => void restore()}>
              <Undo2 size={14} aria-hidden="true" /> {t.detail.restore}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => setConfirm("delete")}>
              {t.detail.deleteForever}
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" disabled={busy} onClick={() => onEdit(detail)}>
              {t.detail.edit}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void duplicate()}>
              <Copy size={14} aria-hidden="true" /> {t.detail.duplicate}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm("trash")}>
              <Trash2 size={14} aria-hidden="true" /> {t.detail.trash}
            </Button>
          </>
        )}
      </div>
      {dialogs}
    </section>
  );
}
