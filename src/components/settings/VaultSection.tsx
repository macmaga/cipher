import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { errorMessage } from "../../lib/errors";
import { useClient } from "../../lib/ClientContext";
import { Button } from "../ui/Button";
import { SettingRow, SettingsGroup } from "./controls";
import styles from "./Section.module.css";

export function VaultSection() {
  const client = useClient();
  const [location, setLocation] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client.vaultLocation().then(
      (path) => alive && setLocation(path),
      () => alive && setError(t.settings.vault.loadError),
    );
    return () => {
      alive = false;
    };
  }, [client]);

  return (
    <div className={styles.section}>
      <SettingsGroup>
        <SettingRow label={t.settings.vault.location}>
          {() => <span className={styles.value}>{location ?? "…"}</span>}
        </SettingRow>
        <SettingRow label={t.settings.vault.openFolder}>
          {(id) => (
            <Button
              id={id}
              variant="secondary"
              onClick={() => {
                setError(null);
                client.openVaultFolder().catch((e: unknown) => setError(errorMessage(e)));
              }}
            >
              {t.settings.vault.openFolder}
            </Button>
          )}
        </SettingRow>
      </SettingsGroup>
      {error !== null ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
