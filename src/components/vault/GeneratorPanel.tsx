import { Copy, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import fr from "../../i18n/fr.json";
import type { GeneratorOptions, PassphraseSeparator } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";
import styles from "./GeneratorPanel.module.css";

type RandomOptions = Extract<GeneratorOptions, { mode: "random" }>;
type PassphraseOptions = Extract<GeneratorOptions, { mode: "passphrase" }>;
type Mode = GeneratorOptions["mode"];

const LENGTH = { min: 8, max: 128 } as const;
const WORDS = { min: 4, max: 10 } as const;

const DEFAULT_RANDOM: RandomOptions = {
  mode: "random",
  length: 20,
  lowercase: true,
  uppercase: true,
  digits: true,
  symbols: true,
  excludeAmbiguous: false,
};

const DEFAULT_PASSPHRASE: PassphraseOptions = {
  mode: "passphrase",
  words: 5,
  separator: "hyphen",
  capitalize: false,
  includeNumber: false,
  // Only list for now; a French list can be offered here later.
  wordlist: "eff_en",
};

const SEPARATORS: PassphraseSeparator[] = ["hyphen", "space", "period", "underscore", "comma"];
const SETS = ["lowercase", "uppercase", "digits", "symbols"] as const;

/** Generator strength label: < 60 bits weak, < 80 fair, < 100 strong, otherwise excellent. */
export function strengthLabel(bits: number): string {
  const { levels } = fr.generator;
  if (bits < 60) return levels.weak;
  if (bits < 80) return levels.fair;
  if (bits < 100) return levels.strong;
  return levels.excellent;
}

function hasSet(o: RandomOptions): boolean {
  return SETS.some((key) => o[key]);
}

/** Enter in an option field must not submit an enclosing form (EntrySheet). */
function blockEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") event.preventDefault();
}

interface Result {
  password: string;
  entropyBits: number;
}

interface NumberControlProps {
  label: string;
  fieldLabel: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

/**
 * Slider plus numeric field. The slider commits at once; the field commits on blur or
 * Enter (no draw per keystroke), and only values within bounds — otherwise it reverts.
 */
function NumberControl({ label, fieldLabel, value, min, max, onChange }: NumberControlProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const labelId = useId();
  function commit(raw: string) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= min && n <= max && n !== value) onChange(n);
  }
  function commitDraft() {
    if (draft !== null) commit(draft);
    setDraft(null);
  }
  return (
    <div className={styles.number}>
      <span id={labelId} className={styles.label}>
        {label}
      </span>
      <div className={styles.numberRow}>
        <input
          type="range"
          className={styles.slider}
          aria-labelledby={labelId}
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => {
            setDraft(null);
            commit(e.target.value);
          }}
        />
        <input
          type="number"
          className={styles.numberField}
          aria-label={fieldLabel}
          min={min}
          max={max}
          step={1}
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            blockEnter(e);
            if (e.key === "Enter") commitDraft();
          }}
        />
      </div>
    </div>
  );
}

interface GeneratorPanelProps {
  /** When given, a « Utiliser » button hands the password over (entry sheet). */
  onUse?: (password: string) => void;
}

/**
 * Password / passphrase generator. Generation happens in Rust; the result lives only
 * in this component's state (gone on unmount), never in the store, never logged.
 */
export function GeneratorPanel({ onUse }: GeneratorPanelProps) {
  const client = useClient();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>("random");
  const [random, setRandom] = useState<RandomOptions>(DEFAULT_RANDOM);
  const [passphrase, setPassphrase] = useState<PassphraseOptions>(DEFAULT_PASSPHRASE);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  // Bumped on every request: only the latest response is shown.
  const seq = useRef(0);
  const modeName = useId();
  const separatorId = useId();

  async function request(options: GeneratorOptions) {
    const mine = ++seq.current;
    try {
      const next = await client.generatePassword(options);
      if (mine !== seq.current) return;
      setResult(next);
      setError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      setResult(null);
      setError(errorMessage(e));
    } finally {
      if (mine === seq.current) setPending(false);
    }
  }

  function generate(options: GeneratorOptions) {
    if (options.mode === "random" && !hasSet(options)) {
      // Nothing to draw from: explain instead of asking Rust for an error.
      seq.current += 1;
      setResult(null);
      setError(null);
      setPending(false);
      return;
    }
    setPending(true);
    void request(options);
  }

  // First draw with the defaults; later requests come from the option handlers.
  // Same sequence guard as request(), written inline because the effect must not call a
  // function that sets state synchronously (react-hooks/set-state-in-effect).
  useEffect(() => {
    const mine = ++seq.current;
    client.generatePassword(DEFAULT_RANDOM).then(
      (next) => {
        if (mine === seq.current) setResult(next);
      },
      (e: unknown) => {
        if (mine === seq.current) setError(errorMessage(e));
      },
    );
    return () => {
      // Unmounted: any response still on its way is dropped.
      seq.current += 1;
    };
  }, [client]);

  function updateRandom(patch: Partial<RandomOptions>) {
    const next = { ...random, ...patch };
    setRandom(next);
    generate(next);
  }

  function updatePassphrase(patch: Partial<PassphraseOptions>) {
    const next = { ...passphrase, ...patch };
    setPassphrase(next);
    generate(next);
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    generate(next === "random" ? random : passphrase);
  }

  const current: GeneratorOptions = mode === "random" ? random : passphrase;
  const noSet = mode === "random" && !hasSet(random);
  const ready = result !== null && !pending && !noSet;

  async function copy() {
    if (result === null) return;
    try {
      setCopyError(null);
      const { clearAfterSeconds } = await client.copyGenerated(result.password);
      toast.show(fr.toast.copied.replace("{seconds}", String(clearAfterSeconds)));
    } catch (e) {
      setCopyError(errorMessage(e));
    }
  }

  const g = fr.generator;
  return (
    <div className={styles.panel}>
      <div className={styles.segmented} role="radiogroup" aria-label={g.mode}>
        {(
          [
            ["random", g.random],
            ["passphrase", g.passphrase],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className={styles.segment}>
            <input
              type="radio"
              name={modeName}
              value={value}
              checked={mode === value}
              onChange={() => switchMode(value)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className={styles.result}>
        <p
          className={styles.password}
          data-testid="generated-password"
          onCopy={(e) => {
            // A native copy would bypass the clipboard exclusions and auto-clear.
            e.preventDefault();
            void copy();
          }}
        >
          {noSet || result === null ? "" : result.password}
        </p>
        {/* Announces entropy and strength after each draw (or why nothing is drawn),
            never the password itself. */}
        <div aria-live="polite" aria-atomic="true" data-testid="generator-live">
          {noSet ? (
            <p className={styles.notice}>{g.noSet}</p>
          ) : result !== null ? (
            <p className={styles.entropy}>
              <span>{g.entropy.replace("{bits}", String(Math.round(result.entropyBits)))}</span>
              <span> · </span>
              <span className={styles.level}>{strengthLabel(result.entropyBits)}</span>
            </p>
          ) : null}
        </div>
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        {copyError !== null ? (
          <p role="alert" className={styles.error}>
            {copyError}
          </p>
        ) : null}
      </div>

      <div className={styles.actions}>
        <Button
          variant="secondary"
          onClick={() => generate(current)}
          disabled={noSet}
          className={styles.iconButton}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {g.regenerate}
        </Button>
        <Button
          variant="secondary"
          onClick={() => void copy()}
          disabled={!ready}
          className={styles.iconButton}
        >
          <Copy size={14} aria-hidden="true" />
          {g.copy}
        </Button>
        {onUse ? (
          <Button
            variant="primary"
            onClick={() => result !== null && onUse(result.password)}
            disabled={!ready}
          >
            {g.use}
          </Button>
        ) : null}
      </div>

      {mode === "random" ? (
        <div className={styles.options}>
          <NumberControl
            label={g.length}
            fieldLabel={g.lengthField}
            value={random.length}
            min={LENGTH.min}
            max={LENGTH.max}
            onChange={(length) => updateRandom({ length })}
          />
          {SETS.map((key) => (
            <label key={key} className={styles.check}>
              <input
                type="checkbox"
                checked={random[key]}
                onChange={(e) => updateRandom({ [key]: e.target.checked })}
              />
              {g[key]}
            </label>
          ))}
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={random.excludeAmbiguous}
              onChange={(e) => updateRandom({ excludeAmbiguous: e.target.checked })}
            />
            {g.excludeAmbiguous}
          </label>
        </div>
      ) : (
        <div className={styles.options}>
          <NumberControl
            label={g.words}
            fieldLabel={g.wordsField}
            value={passphrase.words}
            min={WORDS.min}
            max={WORDS.max}
            onChange={(words) => updatePassphrase({ words })}
          />
          <div className={styles.selectRow}>
            <label htmlFor={separatorId} className={styles.label}>
              {g.separator}
            </label>
            <select
              id={separatorId}
              className={styles.select}
              value={passphrase.separator}
              onChange={(e) =>
                updatePassphrase({ separator: e.target.value as PassphraseSeparator })
              }
            >
              {SEPARATORS.map((s) => (
                <option key={s} value={s}>
                  {g.separators[s]}
                </option>
              ))}
            </select>
          </div>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={passphrase.capitalize}
              onChange={(e) => updatePassphrase({ capitalize: e.target.checked })}
            />
            {g.capitalize}
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={passphrase.includeNumber}
              onChange={(e) => updatePassphrase({ includeNumber: e.target.checked })}
            />
            {g.includeNumber}
          </label>
        </div>
      )}
    </div>
  );
}
