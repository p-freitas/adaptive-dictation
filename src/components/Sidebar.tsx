import {
  BookA,
  Cpu,
  FlaskConical,
  History,
  Home,
  Settings,
} from "lucide-react";
import {
  HistorySettings,
  ModelsSettings,
  VocabularySettings,
} from "./settings";
import { SettingsPage } from "./settings/SettingsPage";

// File name kept from upstream Handy (merge-friendly): the app's pages now
// live in the title bar (TitleBar.tsx), not in a sidebar.

export type SidebarSection = keyof typeof SECTIONS_CONFIG;

interface SectionConfig {
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
  /** `null` when App renders the section itself (Home, Debug: they need its handlers). */
  component: React.ComponentType | null;
  enabled: (settings: any) => boolean;
}

export const SECTIONS_CONFIG = {
  home: {
    labelKey: "nav.home",
    icon: Home,
    component: null,
    enabled: () => true,
  },
  vocabulary: {
    labelKey: "sidebar.vocabulary",
    icon: BookA,
    component: VocabularySettings,
    enabled: () => true,
  },
  history: {
    labelKey: "sidebar.history",
    icon: History,
    component: HistorySettings,
    enabled: () => true,
  },
  models: {
    labelKey: "sidebar.models",
    icon: Cpu,
    component: ModelsSettings,
    enabled: () => true,
  },
  settings: {
    labelKey: "nav.settings",
    icon: Settings,
    component: SettingsPage,
    enabled: () => true,
  },
  debug: {
    labelKey: "sidebar.debug",
    icon: FlaskConical,
    component: null,
    enabled: (settings) => settings?.debug_mode ?? false,
  },
} as const satisfies Record<string, SectionConfig>;
