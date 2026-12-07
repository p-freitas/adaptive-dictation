import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import HandyHand from "./icons/HandyHand";
import NoticeChip from "./footer/NoticeChip";
import TranscriptionStatus from "./footer/TranscriptionStatus";
import UpdateChecker from "./update-checker";
import { useOsType } from "../hooks/useOsType";
import { useSettings } from "../hooks/useSettings";
import { SECTIONS_CONFIG, type SidebarSection } from "./Sidebar";

interface TitleBarProps {
  activeSection: SidebarSection;
  onSectionChange: (section: SidebarSection) => void;
}

/**
 * The window's own title bar: the mark, the app's pages and, outside macOS
 * (which keeps its native traffic lights), the window buttons. The bar itself
 * drags the window; double-clicking it maximizes.
 */
export const TitleBar: React.FC<TitleBarProps> = ({
  activeSection,
  onSectionChange,
}) => {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const osType = useOsType();
  const nativeButtons = osType === "macos";
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (nativeButtons) return;
    const win = getCurrentWindow();
    const sync = () =>
      win
        .isMaximized()
        .then(setMaximized)
        .catch(() => {});
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [nativeButtons]);

  const sections = Object.entries(SECTIONS_CONFIG)
    .filter(([, config]) => config.enabled(settings))
    .map(([id, config]) => ({ id: id as SidebarSection, ...config }));

  const windowButton =
    "grid h-full w-[46px] place-items-center text-ink-2 transition-colors hover:bg-wash hover:text-text-strong";

  return (
    <header
      data-tauri-drag-region
      className="relative flex h-12 shrink-0 items-center gap-3 bg-sidebar ps-4 select-none"
    >
      <HandyHand width={22} height={22} className="pointer-events-none" />

      <nav
        aria-label={t("titlebar.pages")}
        className="mx-auto flex items-center gap-0.5 rounded-full bg-background p-1"
      >
        {sections.map((section) => {
          const active = section.id === activeSection;
          return (
            <button
              key={section.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onSectionChange(section.id)}
              className={`flex h-8 cursor-pointer items-center rounded-full px-3.5 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-logo-primary text-on-primary"
                  : "text-ink-2 hover:bg-wash hover:text-text-strong"
              }`}
            >
              {t(section.labelKey)}
            </button>
          );
        })}
      </nav>

      <div className="flex h-full items-center gap-3 text-xs">
        <TranscriptionStatus onShowHistory={() => onSectionChange("history")} />
        <NoticeChip />
        <UpdateChecker quiet />
        {!nativeButtons && (
          <div className="flex h-full">
            <button
              type="button"
              aria-label={t("titlebar.minimize")}
              className={windowButton}
              onClick={() => getCurrentWindow().minimize()}
            >
              <Minus width={15} height={15} />
            </button>
            <button
              type="button"
              aria-label={t(
                maximized ? "titlebar.restore" : "titlebar.maximize",
              )}
              className={windowButton}
              onClick={() => getCurrentWindow().toggleMaximize()}
            >
              {maximized ? (
                <Copy width={13} height={13} className="-scale-x-100" />
              ) : (
                <Square width={12} height={12} />
              )}
            </button>
            <button
              type="button"
              aria-label={t("titlebar.close")}
              className="grid h-full w-[46px] place-items-center text-ink-2 transition-colors hover:bg-logo-primary hover:text-on-primary"
              onClick={() => getCurrentWindow().close()}
            >
              <X width={16} height={16} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
