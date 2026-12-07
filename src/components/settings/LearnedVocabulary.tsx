import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { commands, type LearnedItem } from "@/bindings";
import { notify } from "@/stores/noticeStore";
import { useSettings } from "../../hooks/useSettings";
import { isComposingKeyEvent } from "../../lib/utils/keyboard";
import { normalizeCustomWord } from "./CustomWords";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { SettingContainer } from "../ui/SettingContainer";
import { ToggleSwitch } from "../ui/ToggleSwitch";
import { SegmentedControl } from "../ui/SegmentedControl";

interface LearnedVocabularyProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
}

const JSON_FILTER = [{ name: "JSON", extensions: ["json"] }];

/** A learned word's level: coral once the app corrects it by itself. */
const LEVEL_CHIP: Record<LearnedItem["level"], string> = {
  hint: "border border-line-strong text-ink-2",
  active: "bg-logo-primary/15 text-logo-primary",
  removed: "border border-line text-ink-3",
};
const MAX_WORD = 50;

/** Which words the list shows. */
type Filter = "all" | "active" | "hint" | "own";

/**
 * A word being edited: one of the user's own words (settings.custom_words,
 * by index) or a learned item. `original` is what is heard, optional.
 */
type Editing =
  | { kind: "own"; index: number; original: string; corrected: string }
  | { kind: "learned"; id: number; original: string; corrected: string };

/**
 * One list of the words recognition should get right: the user's own words
 * (Handy's custom words, always given to the model) and what was learned
 * from corrections in the Live Composer. A word with what is usually heard
 * becomes a learned pair, active at once; clearing what is heard turns a
 * pair back into an own word.
 */
export const LearnedVocabulary: React.FC<LearnedVocabularyProps> = React.memo(
  ({ descriptionMode = "tooltip", grouped = false }) => {
    const { t } = useTranslation();
    const { getSetting, updateSetting, isUpdating } = useSettings();
    const ownWords = getSetting("custom_words") || [];
    const [items, setItems] = useState<LearnedItem[]>([]);
    const [word, setWord] = useState("");
    const [heard, setHeard] = useState("");
    const [editing, setEditing] = useState<Editing | null>(null);
    const [filter, setFilter] = useState<Filter>("all");

    const k = (key: string) => `settings.advanced.learning.${key}`;

    const reload = useCallback(async () => {
      const result = await commands.learningItems();
      if (result.status === "ok") setItems(result.data);
    }, []);

    useEffect(() => {
      reload();
    }, [reload]);

    /** Shows a command's error code ("invalid", "duplicate") or a generic one. */
    const failed = (code: string) =>
      notify({
        title: t(
          ["invalid", "duplicate"].includes(code)
            ? k(`edit.${code}`)
            : k("failed"),
        ),
      });

    /** Runs a command, then shows the list as it is now. */
    const run = async (
      action: () => Promise<
        { status: "ok" } | { status: "error"; error: string }
      >,
    ) => {
      const result = await action();
      if (result.status === "error") failed(result.error);
      await reload();
      return result.status === "ok";
    };

    /**
     * Saves a word: with what is heard it is a learned pair, without it an
     * own word. `from` is what it was (null for a new one), so a pair can
     * become an own word and the other way round.
     */
    const store = async (
      corrected: string,
      original: string,
      from: Editing | null,
    ): Promise<boolean> => {
      const w = normalizeCustomWord(corrected);
      const h = original.trim();
      if (!w || w.length > MAX_WORD) {
        failed("invalid");
        return false;
      }
      const others = ownWords.filter(
        (_, i) => !(from?.kind === "own" && i === from.index),
      );
      if (h) {
        const ok = await run(() =>
          from?.kind === "learned"
            ? commands.learningUpdate(from.id, h, w)
            : commands.learningAdd(h, w),
        );
        if (ok && from?.kind === "own") updateSetting("custom_words", others);
        return ok;
      }
      if (others.includes(w)) {
        notify({
          title: t("settings.advanced.customWords.duplicate", { word: w }),
        });
        return false;
      }
      if (
        from?.kind === "learned" &&
        !(await run(() => commands.learningDelete(from.id)))
      )
        return false;
      updateSetting(
        "custom_words",
        from?.kind === "own"
          ? ownWords.map((x, i) => (i === from.index ? w : x))
          : [...others, w],
      );
      return true;
    };

    const add = async () => {
      if (await store(word, heard, null)) {
        setWord("");
        setHeard("");
      }
    };

    const saveEdit = async () => {
      if (
        editing &&
        (await store(editing.corrected, editing.original, editing))
      )
        setEditing(null);
    };

    const keys = (onEnter: () => void) => (e: React.KeyboardEvent) => {
      if (isComposingKeyEvent(e.nativeEvent)) return;
      if (e.key === "Enter") onEnter();
      else if (e.key === "Escape") setEditing(null);
    };

    const deleteLearned = async () => {
      const sure = await ask(t(k("deleteAllConfirm")), { kind: "warning" });
      if (sure) await run(commands.learningDeleteAll);
    };

    const exportItems = async () => {
      const path = await save({
        defaultPath: "vocabulary.json",
        filters: JSON_FILTER,
      });
      if (path) await run(() => commands.learningExport(path));
    };

    const importItems = async () => {
      const path = await open({ multiple: false, filters: JSON_FILTER });
      if (typeof path === "string")
        await run(() => commands.learningImport(path));
    };

    const iconButton = (
      label: string,
      onClick: () => void,
      icon: React.ReactNode,
    ) => (
      <Button
        onClick={onClick}
        variant="ghost"
        size="sm"
        aria-label={label}
        title={label}
      >
        {icon}
      </Button>
    );

    const pencil = <Pencil className="w-3 h-3" aria-hidden />;
    const cross = (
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
    );

    const editRow = (e: Editing) => (
      <li
        key={e.kind === "own" ? `own-${e.index}` : e.id}
        className="flex items-center gap-2 py-2 text-sm"
      >
        <Input
          type="text"
          variant="compact"
          className="w-36"
          value={e.corrected}
          onChange={(ev) => setEditing({ ...e, corrected: ev.target.value })}
          onKeyDown={keys(saveEdit)}
          aria-label={t(k("edit.corrected"))}
          placeholder={t(k("edit.corrected"))}
          autoFocus
        />
        <span className="text-ink-3">{t(k("edit.was"))}</span>
        <Input
          type="text"
          variant="compact"
          className="w-36"
          value={e.original}
          onChange={(ev) => setEditing({ ...e, original: ev.target.value })}
          onKeyDown={keys(saveEdit)}
          aria-label={t(k("add.heard"))}
          placeholder={t(k("add.heard"))}
        />
        <span className="flex-1" />
        <Button onClick={saveEdit} variant="primary" size="sm">
          {t(k("edit.save"))}
        </Button>
        <Button onClick={() => setEditing(null)} variant="ghost" size="sm">
          {t(k("edit.cancel"))}
        </Button>
      </li>
    );

    const empty = ownWords.length === 0 && items.length === 0;

    return (
      <>
        <ToggleSwitch
          checked={getSetting("learn_from_corrections") ?? true}
          onChange={(enabled) =>
            updateSetting("learn_from_corrections", enabled)
          }
          isUpdating={isUpdating("learn_from_corrections")}
          label={t(k("toggle.label"))}
          description={t(k("toggle.description"))}
          descriptionMode={descriptionMode}
          grouped={grouped}
        />
        <SettingContainer
          title={t(k("title"))}
          description={t(k("description"))}
          descriptionMode={descriptionMode}
          grouped={grouped}
        >
          <div className="flex items-center gap-2">
            <Button onClick={importItems} variant="secondary" size="sm">
              {t(k("import"))}
            </Button>
            <Button
              onClick={exportItems}
              variant="secondary"
              size="sm"
              disabled={empty}
            >
              {t(k("export"))}
            </Button>
            <Button
              onClick={deleteLearned}
              variant="danger-ghost"
              size="sm"
              disabled={!items.length}
            >
              {t(k("deleteAll"))}
            </Button>
          </div>
        </SettingContainer>
        <div
          className={`px-4 pt-3 pb-2 flex flex-col gap-3 ${grouped ? "" : "rounded-[14px] bg-surface"}`}
        >
          <div className="flex items-center gap-2">
            <Input
              type="text"
              variant="compact"
              className="w-40"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={keys(add)}
              aria-label={t(k("add.word"))}
              placeholder={t(k("add.word"))}
              disabled={isUpdating("custom_words")}
            />
            <Input
              type="text"
              variant="compact"
              className="w-44"
              value={heard}
              onChange={(e) => setHeard(e.target.value)}
              onKeyDown={keys(add)}
              aria-label={t(k("add.heard"))}
              placeholder={t(k("add.heard"))}
              disabled={isUpdating("custom_words")}
            />
            <Button
              onClick={add}
              variant="primary"
              size="md"
              disabled={!word.trim() || isUpdating("custom_words")}
            >
              {t(k("add.button"))}
            </Button>
          </div>
          {!empty && (
            <SegmentedControl<Filter>
              label={t(k("filter.label"))}
              value={filter}
              onChange={setFilter}
              options={(["all", "active", "hint", "own"] as const).map((f) => ({
                value: f,
                label: t(k(`filter.${f}`)),
              }))}
            />
          )}
          {empty ? (
            <p className="pb-2 text-sm text-ink-3">{t(k("empty"))}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line border-t border-line">
              {(filter === "all" || filter === "own" ? ownWords : []).map(
                (own, index) =>
                  editing?.kind === "own" && editing.index === index ? (
                    editRow(editing)
                  ) : (
                    <li
                      key={`own-${own}`}
                      className="flex items-center gap-3 py-2 text-sm"
                    >
                      <span className="text-[16px] font-semibold text-text-strong">
                        {own}
                      </span>
                      <span className="flex-1" />
                      <span
                        className="rounded-full border border-line-strong px-2 py-px text-xs text-ink-2"
                        title={t(k("ownTitle"))}
                      >
                        {t(k("own"))}
                      </span>
                      {iconButton(
                        t(k("edit.label"), { term: own }),
                        () =>
                          setEditing({
                            kind: "own",
                            index,
                            original: "",
                            corrected: own,
                          }),
                        pencil,
                      )}
                      {iconButton(
                        t("settings.advanced.customWords.remove", {
                          word: own,
                        }),
                        () =>
                          updateSetting(
                            "custom_words",
                            ownWords.filter((_, i) => i !== index),
                          ),
                        cross,
                      )}
                    </li>
                  ),
              )}
              {(filter === "own"
                ? []
                : filter === "all"
                  ? items
                  : items.filter((i) => i.level === filter)
              ).map((item) =>
                editing?.kind === "learned" && editing.id === item.id ? (
                  editRow(editing)
                ) : (
                  <li
                    key={item.id}
                    className={`flex items-center gap-3 py-2 text-sm ${item.level === "removed" ? "opacity-60" : ""}`}
                  >
                    <span className="text-[16px] font-semibold text-text-strong">
                      {item.corrected}
                    </span>
                    <span className="italic text-ink-3 truncate">
                      {t(k("was"), { original: item.original })}
                    </span>
                    <span className="flex-1" />
                    <span
                      className={`rounded-full px-2 py-px text-xs ${LEVEL_CHIP[item.level]}`}
                      title={
                        item.sessions === 0
                          ? t(k("addedByYou"))
                          : t(k("sessions"), { count: item.sessions })
                      }
                    >
                      {t(k(`level.${item.level}`))}
                    </span>
                    {iconButton(
                      t(k("edit.label"), { term: item.corrected }),
                      () =>
                        setEditing({
                          kind: "learned",
                          id: item.id,
                          original: item.original,
                          corrected: item.corrected,
                        }),
                      pencil,
                    )}
                    {iconButton(
                      t(k("delete"), { term: item.corrected }),
                      () => run(() => commands.learningDelete(item.id)),
                      cross,
                    )}
                  </li>
                ),
              )}
            </ul>
          )}
        </div>
      </>
    );
  },
);
