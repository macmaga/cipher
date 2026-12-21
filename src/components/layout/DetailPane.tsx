import { Copy, ExternalLink, KeyRound, Star, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import fr from "../../i18n/fr.json";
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

const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });
const formatDate = (ms: number) => dateFormat.format(new Date(ms));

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

type Confirm = "delete" | "emptyTrash" | "openSite" | null;

export function DetailPane({ onEdit }: { onEdit: (entry: EntryDetail) => void }) {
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
      toast.show(fr.toast.copied.replace("{seconds}", String(clearAfterSeconds)));
    });
  const openSite = () =>
    run(async () => {
      if (!detail) return;
      await client.openEntryUrl(detail.id);
    });

  const trash = () =>
    run(async () => {
      if (!detail) return;
      await client.trashEntry(detail.id);
      select(null);
      await refreshEntries();
    });
  const restore = () =>
    run(async () => {
      if (!detail) return;
      await client.restoreEntry(detail.id);
      select(null);
      await refreshEntries();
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
    });
  const emptyTrash = () =>
    run(async () => {
      setConfirm(null);
      await client.emptyTrash();
      select(null);
      await refreshEntries();
    });

  const trashBar = inTrash ? (
    <div className={styles.trashBar}>
      <Button
        variant="danger"
        disabled={trashCount === 0 || busy}
        onClick={() => setConfirm("emptyTrash")}
      >
        {fr.detail.emptyTrash}
      </Button>
    </div>
  ) : null;

  const dialogs = (
    <>
      <ConfirmDialog
        open={confirm === "openSite"}
        title={fr.detail.openSiteTitle}
        message={`${fr.detail.urlCredentialsWarning} ${fr.detail.openSiteMessage}`}
        confirmLabel={fr.detail.openSiteAnyway}
        onConfirm={() => {
          setConfirm(null);
          void openSite();
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title={fr.detail.deleteTitle}
        message={fr.detail.deleteMessage}
        confirmLabel={fr.detail.deleteForever}
        danger
        onConfirm={() => void deleteForever()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "emptyTrash"}
        title={fr.detail.emptyTrashTitle}
        message={fr.detail.emptyTrashMessage}
        confirmLabel={fr.detail.emptyTrash}
        danger
        onConfirm={() => void emptyTrash()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );

  if (selectedId === null || detail === null) {
    return (
      <section className={styles.pane}>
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
              title={fr.detail.none}
              hint={fr.detail.noneHint}
            />
          ) : error === null ? (
            <p className={styles.loading}>{fr.detail.loading}</p>
          ) : null}
        </div>
        {dialogs}
      </section>
    );
  }

  const trashed = detail.deletedAt !== null;
  return (
    <section className={styles.pane}>
      {trashBar}
      <div className={styles.scroll}>
        <header className={styles.header}>
          <Avatar title={detail.title} size={64} />
          <div className={styles.headText}>
            <h2 className={styles.title}>{detail.title}</h2>
            {detail.favorite ? (
              <span className={styles.favorite}>
                <Star size={13} fill="currentColor" aria-hidden="true" />
                {fr.detail.favorite}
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
                label={fr.detail.website}
                breakAnywhere
                actions={
                  isHttpUrl(detail.url) ? (
                    <RowButton
                      label={fr.detail.openSite}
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
                  {fr.detail.urlCredentialsWarning}
                </p>
              ) : null}
              <CardRow
                label={fr.detail.username}
                breakAnywhere
                actions={
                  detail.username ? (
                    <RowButton
                      label={fr.detail.copyUsername}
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
                label={fr.detail.password}
                actions={
                  detail.hasPassword ? (
                    <RowButton
                      label={fr.detail.copyPassword}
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
                <CardRow label={fr.detail.notes}>
                  <span className={styles.multiline}>{detail.notes}</span>
                </CardRow>
              </Card>
            ) : null}
          </>
        ) : (
          <Card>
            <CardRow label={fr.detail.text}>
              <span className={styles.multiline}>{detail.text}</span>
            </CardRow>
          </Card>
        )}

        {detail.tags.length > 0 ? (
          <Card>
            <CardRow label={fr.detail.tags}>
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
          <CardRow label={fr.detail.created}>{formatDate(detail.createdAt)}</CardRow>
          <CardRow label={fr.detail.updated}>{formatDate(detail.updatedAt)}</CardRow>
        </Card>

        {detail.passwordHistory.length > 0 ? (
          <section aria-label={fr.detail.history}>
            <h3 className={styles.section}>{fr.detail.history}</h3>
            <Card>
              {detail.passwordHistory.map((h, i) => (
                <CardRow key={`${h.changedAt}-${i}`} label={fr.detail.historyLabel}>
                  {formatDate(h.changedAt)}
                </CardRow>
              ))}
            </Card>
          </section>
        ) : null}

        <div className={styles.actions}>
          {trashed ? (
            <>
              <Button variant="secondary" disabled={busy} onClick={() => void restore()}>
                <Undo2 size={14} aria-hidden="true" /> {fr.detail.restore}
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => setConfirm("delete")}>
                {fr.detail.deleteForever}
              </Button>
            </>
          ) : (
            <>
              <Button variant="primary" disabled={busy} onClick={() => onEdit(detail)}>
                {fr.detail.edit}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => void duplicate()}>
                <Copy size={14} aria-hidden="true" /> {fr.detail.duplicate}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => void trash()}>
                <Trash2 size={14} aria-hidden="true" /> {fr.detail.trash}
              </Button>
            </>
          )}
        </div>
      </div>
      {dialogs}
    </section>
  );
}
