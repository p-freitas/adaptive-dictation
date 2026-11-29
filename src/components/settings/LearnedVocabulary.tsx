import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { commands, type LearnedItem } from "@/bindings";
import { notify } from "@/stores/noticeStore";
import { useSettings } from "../../hooks/useSettings";
import { Button } from "../ui/Button";
import { SettingContainer } from "../ui/SettingContainer";
import { ToggleSwitch } from "../ui/ToggleSwitch";

interface LearnedVocabularyProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
}

const JSON_FILTER = [{ name: "JSON", extensions: ["json"] }];

/**
 * What the app learned from corrections in the Live Composer: see it, delete
 * it, move it to another computer. There is nothing to approve here; the
 * correction itself was the approval.
 */
export const LearnedVocabulary: React.FC<LearnedVocabularyProps> = React.memo(
  ({ descriptionMode = "tooltip", grouped = false }) => {
    const { t } = useTranslation();
    const { getSetting, updateSetting, isUpdating } = useSettings();
    const [items, setItems] = useState<LearnedItem[]>([]);

    const reload = useCallback(async () => {
      const result = await commands.learningItems();
      if (result.status === "ok") setItems(result.data);
    }, []);

    useEffect(() => {
      reload();
    }, [reload]);

    /** Runs a command, then shows the list as it is now. */
    const run = async (
      action: () => Promise<{ status: "ok" } | { status: "error" }>,
    ) => {
      const result = await action();
      if (result.status === "error")
        notify({ title: t("settings.advanced.learning.failed") });
      await reload();
    };

    const deleteAll = async () => {
      const sure = await ask(t("settings.advanced.learning.deleteAllConfirm"), {
        kind: "warning",
      });
      if (sure) await run(commands.learningDeleteAll);
    };

    const exportItems = async () => {
      const path = await save({
        defaultPath: "learned-vocabulary.json",
        filters: JSON_FILTER,
      });
      if (path) await run(() => commands.learningExport(path));
    };

    const importItems = async () => {
      const path = await open({ multiple: false, filters: JSON_FILTER });
      if (typeof path === "string")
        await run(() => commands.learningImport(path));
    };

    const levelLabel = (item: LearnedItem) =>
      t(`settings.advanced.learning.level.${item.level}`);

    return (
      <>
        <ToggleSwitch
          checked={getSetting("learn_from_corrections") ?? true}
          onChange={(enabled) =>
            updateSetting("learn_from_corrections", enabled)
          }
          isUpdating={isUpdating("learn_from_corrections")}
          label={t("settings.advanced.learning.toggle.label")}
          description={t("settings.advanced.learning.toggle.description")}
          descriptionMode={descriptionMode}
          grouped={grouped}
        />
        <SettingContainer
          title={t("settings.advanced.learning.title")}
          description={t("settings.advanced.learning.description")}
          descriptionMode={descriptionMode}
          grouped={grouped}
        >
          <div className="flex items-center gap-2">
            <Button onClick={importItems} variant="secondary" size="sm">
              {t("settings.advanced.learning.import")}
            </Button>
            <Button
              onClick={exportItems}
              variant="secondary"
              size="sm"
              disabled={!items.length}
            >
              {t("settings.advanced.learning.export")}
            </Button>
            <Button
              onClick={deleteAll}
              variant="danger-ghost"
              size="sm"
              disabled={!items.length}
            >
              {t("settings.advanced.learning.deleteAll")}
            </Button>
          </div>
        </SettingContainer>
        <div
          className={`px-4 p-2 ${grouped ? "" : "rounded-lg border border-line"}`}
        >
          {items.length === 0 ? (
            <p className="text-sm text-ink-3">
              {t("settings.advanced.learning.empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`flex items-center gap-2 text-sm ${item.level === "removed" ? "opacity-60" : ""}`}
                >
                  <span className="font-medium">{item.corrected}</span>
                  <span className="text-ink-3 truncate">
                    {t("settings.advanced.learning.was", {
                      original: item.original,
                    })}
                  </span>
                  <span className="flex-1" />
                  <span
                    className="text-xs text-ink-3"
                    title={t("settings.advanced.learning.sessions", {
                      count: item.sessions,
                    })}
                  >
                    {levelLabel(item)}
                  </span>
                  <Button
                    onClick={() => run(() => commands.learningDelete(item.id))}
                    variant="ghost"
                    size="sm"
                    aria-label={t("settings.advanced.learning.delete", {
                      term: item.corrected,
                    })}
                    title={t("settings.advanced.learning.delete", {
                      term: item.corrected,
                    })}
                  >
                    <svg
                      className="w-3 h-3"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M6 18L18 6M6 6l12 12"
                      />
                    </svg>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </>
    );
  },
);
