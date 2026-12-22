import { useEffect, useState } from "react";
import { t } from "../../i18n";
import type { AppInfo } from "../../lib/api";
import { useClient } from "../../lib/ClientContext";
import { errorMessage } from "../../lib/errors";
import { AppIcon } from "../ui/AppIcon";
import { Button } from "../ui/Button";
import { InfoRow, SettingsGroup } from "./controls";
import styles from "./Section.module.css";

export function AboutSection() {
  const client = useClient();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client.appInfo().then(
      (value) => alive && setInfo(value),
      () => alive && setError(t.settings.about.loadError),
    );
    return () => {
      alive = false;
    };
  }, [client]);

  return (
    <div className={styles.section}>
      <AppIcon className={styles.appIcon} />
      <SettingsGroup>
        <InfoRow label={t.app.name}>
          <span className={`${styles.value} ${styles.muted}`}>{info?.name ?? "…"}</span>
        </InfoRow>
        <InfoRow label={t.settings.about.version}>
          <span className={styles.value}>{info?.version ?? "…"}</span>
        </InfoRow>
        <InfoRow label={t.settings.about.license}>
          <span className={styles.value}>{t.settings.about.licenseValue}</span>
        </InfoRow>
      </SettingsGroup>
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            setError(null);
            client.openSourcePage().catch((e: unknown) => setError(errorMessage(e)));
          }}
        >
          {t.settings.about.source}
        </Button>
      </div>
      {error !== null ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
