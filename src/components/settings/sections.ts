import type { ComponentType } from "react";
import { t } from "../../i18n";
import { AboutSection } from "./AboutSection";
import { AppearanceSection } from "./AppearanceSection";
import { GeneralSection } from "./GeneralSection";
import { SecuritySection } from "./SecuritySection";
import { ShortcutsSection } from "./ShortcutsSection";
import { TransferSection } from "./TransferSection";
import { VaultSection } from "./VaultSection";

export type SettingsSectionId =
  "general" | "security" | "appearance" | "vault" | "transfer" | "shortcuts" | "about";

export interface SettingsSectionDef {
  id: SettingsSectionId;
  label: () => string;
  Component: ComponentType;
}

/** Display order. To add a section: add its id above, then register it here. */
export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = [
  { id: "general", label: () => t.settings.sections.general, Component: GeneralSection },
  { id: "security", label: () => t.settings.sections.security, Component: SecuritySection },
  { id: "appearance", label: () => t.settings.sections.appearance, Component: AppearanceSection },
  { id: "vault", label: () => t.settings.sections.vault, Component: VaultSection },
  { id: "transfer", label: () => t.settings.sections.transfer, Component: TransferSection },
  { id: "shortcuts", label: () => t.settings.sections.shortcuts, Component: ShortcutsSection },
  { id: "about", label: () => t.settings.sections.about, Component: AboutSection },
];
