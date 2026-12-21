import { Wand2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import fr from "../../i18n/fr.json";
import type { EntryDetail, EntryInput } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { hasCredentials } from "../../lib/url";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { TextArea } from "../ui/TextArea";
import { TextField } from "../ui/TextField";
import { GeneratorPanel } from "./GeneratorPanel";
import styles from "./EntrySheet.module.css";

export type EntrySheetMode = { kind: "create" } | { kind: "edit"; entry: EntryDetail };

interface EntrySheetProps {
  open: boolean;
  mode: EntrySheetMode;
  onClose: () => void;
  onSaved: (detail: EntryDetail) => void;
}

interface FormState {
  type: "login" | "secure_note";
  title: string;
  url: string;
  username: string;
  password: string;
  notes: string;
  text: string;
  tags: string;
  favorite: boolean;
}

function initialState(mode: EntrySheetMode): FormState {
  if (mode.kind === "edit") {
    const e = mode.entry;
    return {
      type: e.kind,
      title: e.title,
      url: e.url ?? "",
      username: e.username ?? "",
      password: "",
      notes: e.notes ?? "",
      text: e.text ?? "",
      tags: e.tags.join(", "),
      favorite: e.favorite,
    };
  }
  return {
    type: "login",
    title: "",
    url: "",
    username: "",
    password: "",
    notes: "",
    text: "",
    tags: "",
    favorite: false,
  };
}

/** Splits on commas, trims, drops empties and case-insensitive duplicates (first wins). */
export function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const tag = part.trim();
    const key = tag.toLowerCase();
    if (tag === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

export function EntrySheet({ open, mode, onClose, onSaved }: EntrySheetProps) {
  const client = useClient();
  const [form, setForm] = useState<FormState>(() => initialState(mode));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const inFlight = useRef(false);
  const wandRef = useRef<HTMLButtonElement>(null);

  // Every open/close transition starts from a clean form (typed password included).
  if (wasOpen !== open) {
    setWasOpen(open);
    setForm(initialState(mode));
    setError(null);
    setBusy(false);
    setGeneratorOpen(false);
  }

  const passwordHintId = useId();
  const generatorId = useId();
  const tagsHintId = useId();
  const isEdit = mode.kind === "edit";
  // A save in flight cannot be abandoned: ignore close requests until it settles.
  const guardedClose = () => {
    if (!busy) onClose();
  };
  function switchType(type: FormState["type"]) {
    if (type === form.type) return;
    const blank = initialState({ kind: "create" });
    setForm((f) => ({ ...blank, type, title: f.title, tags: f.tags, favorite: f.favorite }));
    setGeneratorOpen(false);
  }

  function applyGenerated(password: string) {
    set("password", password);
    setGeneratorOpen(false);
    wandRef.current?.focus();
  }

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const canSave = form.title.trim() !== "" && !busy;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const base = {
      title: form.title.trim(),
      favorite: form.favorite,
      tags: parseTags(form.tags),
      folder: mode.kind === "edit" ? mode.entry.folder : null,
    };
    const input: EntryInput =
      form.type === "login"
        ? {
            ...base,
            fields: {
              type: "login",
              url: form.url.trim(),
              username: form.username,
              password: isEdit && form.password === "" ? null : form.password,
              notes: form.notes,
            },
          }
        : { ...base, fields: { type: "secure_note", text: form.text } };
    let detail: EntryDetail;
    try {
      detail =
        mode.kind === "edit"
          ? await client.updateEntry(mode.entry.id, input)
          : await client.createEntry(input);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      inFlight.current = false;
      return;
    }
    // Saved: callbacks run outside the try so a parent error is never shown as a save error.
    setBusy(false);
    inFlight.current = false;
    try {
      onSaved(detail);
    } catch (e) {
      console.error("onSaved handler failed", e);
    }
    onClose();
  }

  const isLogin = form.type === "login";
  return (
    <Sheet
      open={open}
      title={isEdit ? fr.entry.editTitle : fr.entry.createTitle}
      onClose={guardedClose}
    >
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <div className={styles.body}>
          {!isEdit ? (
            <fieldset className={styles.group}>
              <legend className={styles.legend}>{fr.entry.type}</legend>
              <div className={styles.segmented} role="radiogroup" aria-label={fr.entry.type}>
                {(
                  [
                    ["login", fr.entry.login],
                    ["secure_note", fr.entry.secureNote],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className={styles.segment}>
                    <input
                      type="radio"
                      name="entry-type"
                      value={value}
                      checked={form.type === value}
                      onChange={() => switchType(value)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <TextField
            label={fr.entry.title}
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
            autoComplete="off"
            required
          />
          {isLogin ? (
            <>
              <TextField
                label={fr.entry.website}
                value={form.url}
                onChange={(e) => set("url", e.target.value)}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                inputMode="url"
              />
              {hasCredentials(form.url) ? (
                <p role="note" className={styles.urlWarning}>
                  {fr.entry.urlCredentialsWarning}
                </p>
              ) : null}
              <TextField
                label={fr.entry.username}
                value={form.username}
                onChange={(e) => set("username", e.target.value)}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
              />
              <div className={styles.group}>
                <div className={styles.passwordField}>
                  <TextField
                    label={fr.entry.password}
                    type="password"
                    value={form.password}
                    onChange={(e) => set("password", e.target.value)}
                    autoComplete="new-password"
                    spellCheck={false}
                    autoCapitalize="off"
                    aria-describedby={isEdit ? passwordHintId : undefined}
                    className={styles.passwordInput}
                  />
                  <button
                    ref={wandRef}
                    type="button"
                    className={styles.wand}
                    aria-label={fr.generator.entryWand}
                    title={fr.generator.entryWand}
                    aria-expanded={generatorOpen}
                    aria-controls={generatorOpen ? generatorId : undefined}
                    onClick={() => setGeneratorOpen((o) => !o)}
                  >
                    <Wand2 size={14} aria-hidden="true" />
                  </button>
                </div>
                {isEdit ? (
                  <span id={passwordHintId} className={styles.hint}>
                    {fr.entry.passwordKeepHint}
                  </span>
                ) : null}
                {generatorOpen ? (
                  <div id={generatorId} className={styles.generator}>
                    <GeneratorPanel onUse={applyGenerated} />
                  </div>
                ) : null}
              </div>
              <TextArea
                label={fr.entry.notes}
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
              />
            </>
          ) : (
            <TextArea
              label={fr.entry.text}
              value={form.text}
              onChange={(e) => set("text", e.target.value)}
            />
          )}
          <div className={styles.group}>
            <TextField
              label={fr.entry.tags}
              value={form.tags}
              onChange={(e) => set("tags", e.target.value)}
              autoComplete="off"
              aria-describedby={tagsHintId}
            />
            <span id={tagsHintId} className={styles.hint}>
              {fr.entry.tagsHint}
            </span>
          </div>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={form.favorite}
              onChange={(e) => set("favorite", e.target.checked)}
            />
            {fr.entry.favorite}
          </label>
        </div>
        {error !== null ? (
          <span role="alert" className={styles.error}>
            {error}
          </span>
        ) : null}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {fr.ui.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={!canSave}>
            {fr.entry.save}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
