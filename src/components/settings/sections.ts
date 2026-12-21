import type { ComponentType } from "react";
import { t } from "../../i18n";
import { AboutSection } from "./AboutSection";
import { AppearanceSection } from "./AppearanceSection";
import { GeneralSection } from "./GeneralSection";
import { SecuritySection } from "./SecuritySection";
import { VaultSection } from "./VaultSection";

export type SettingsSectionId =
  "general" | "security" | "appearance" | "vault" | "shortcuts" | "about";

export interface SettingsSectionDef {
  id: SettingsSectionId;
  label: () => string;
  Component: ComponentType;
}

/** Placeholder for sections filled in by a later task. */
function Empty() {
  return null;
}

/** Display order. To add a section: add its id above, then register it here. */
export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = [
  { id: "general", label: () => t.settings.sections.general, Component: GeneralSection },
  { id: "security", label: () => t.settings.sections.security, Component: SecuritySection },
  { id: "appearance", label: () => t.settings.sections.appearance, Component: AppearanceSection },
  { id: "vault", label: () => t.settings.sections.vault, Component: VaultSection },
  { id: "shortcuts", label: () => t.settings.sections.shortcuts, Component: Empty },
  { id: "about", label: () => t.settings.sections.about, Component: AboutSection },
];
