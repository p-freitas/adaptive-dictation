import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import {
  commands,
  type HistoryEntry,
  type LearnedItem,
  type ShortcutActivation,
} from "@/bindings";
import { Keycaps } from "@/components/shared/Keycaps";
import { Switch } from "@/components/ui/Switch";
import HandyHand from "@/components/icons/HandyHand";
import ModelSelector from "@/components/model-selector";
import { useSettings } from "@/hooks/useSettings";
import { useOsType } from "@/hooks/useOsType";
import { languageName } from "@/lib/constants/languages";
import { copyToClipboard } from "@/components/settings/history/clipboard";
import type { SidebarSection } from "@/components/Sidebar";

/** How many learned words Home shows as chips. */
const RECENT_WORDS = 8;

const VERB: Record<ShortcutActivation, string> = {
  hold_or_toggle: "home.verb.holdOrPress",
  push_to_talk: "home.verb.hold",
  toggle: "home.verb.press",
};

/** A Home panel: a title, what it holds, and a link to its page. */
const Panel: React.FC<{
  title: string;
  link?: { label: string; onClick: () => void };
  className?: string;
  children: React.ReactNode;
}> = ({ title, link, className = "", children }) => (
  <section
    className={`flex flex-col gap-3 rounded-[16px] bg-surface p-4 ${className}`}
  >
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-[13px] font-semibold text-ink-2">{title}</h2>
      {link && (
        <button
          type="button"
          onClick={link.onClick}
          className="flex cursor-pointer items-center gap-0.5 text-xs font-medium text-ink-2 transition-colors hover:text-logo-primary"
        >
          {link.label}
          <ArrowUpRight width={13} height={13} />
        </button>
      )}
    </div>
    {children}
  </section>
);

/**
 * The app's first page: how to dictate (the shortcuts, as keys), what the
 * app has learned, the engine in use and the last dictation.
 */
export const HomeSection: React.FC<{
  onNavigate: (section: SidebarSection) => void;
}> = ({ onNavigate }) => {
  const { t, i18n } = useTranslation();
  const { getSetting, updateSetting, isUpdating } = useSettings();
  const osType = useOsType();
  const [learned, setLearned] = useState<LearnedItem[]>([]);
  const [last, setLast] = useState<HistoryEntry | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    commands.learningItems().then((r) => {
      if (r.status === "ok") setLearned(r.data);
    });
    commands.getHistoryEntries(null, 1).then((r) => {
      if (r.status === "ok") setLast(r.data.entries[0] ?? null);
    });
  }, []);

  const bindings = getSetting("bindings") ?? {};
  const dictate = bindings.transcribe?.current_binding;
  const composer = bindings.live_composer?.current_binding;
  const activation = (getSetting("shortcut_activation") ??
    "hold_or_toggle") as ShortcutActivation;

  const ownWords = getSetting("custom_words") ?? [];
  const applied = learned.filter((i) => i.level !== "removed");
  const active = applied.filter((i) => i.level === "active").length;
  const words = [
    ...[...applied]
      .sort((a, b) => b.last_seen - a.last_seen)
      .map((i) => ({ word: i.corrected, active: i.level === "active" })),
    ...ownWords.map((w) => ({ word: w, active: false })),
  ].slice(0, RECENT_WORDS);

  const languages = getSetting("spoken_languages") ?? [];
  const lastText = last?.transcription_text.trim() ?? "";

  const copy = async () => {
    if (await copyToClipboard(lastText)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="max-w-3xl w-full mx-auto flex flex-col gap-4">
      {/* The hero: the one thing to know, as the keys to press. */}
      <section className="relative overflow-hidden rounded-[20px] bg-surface px-7 pt-7 pb-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_120%_at_100%_0%,color-mix(in_srgb,var(--color-logo-primary)_20%,transparent),transparent_62%)]"
        />
        <HandyHand
          width={168}
          height={168}
          className="pointer-events-none absolute -end-6 -top-5 opacity-[0.09]"
        />
        <div className="relative">
          <p className="text-[13px] font-medium text-logo-primary">
            {t("home.ready")}
          </p>
          <h1 className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[28px] leading-[1.2] font-semibold tracking-[-0.025em] text-text-strong">
            <span>{t(VERB[activation])}</span>
            {dictate && <Keycaps binding={dictate} osType={osType} size="lg" />}
            <span>{t("home.andSpeak")}</span>
          </h1>
          <p className="mt-3 text-[14px] text-ink-2">{t("home.pasteHint")}</p>
          {composer && (
            <div className="mt-6 flex items-start gap-3 border-t border-line pt-4">
              <Keycaps
                binding={composer}
                osType={osType}
                size="line"
                className="shrink-0"
              />
              <p className="text-[13px] leading-[1.5] text-ink-2">
                <span className="font-semibold text-text-strong">
                  {t("home.composerTitle")}
                </span>{" "}
                {t("home.composer")}
              </p>
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-4 max-[620px]:grid-cols-1">
        <Panel
          title={t("home.learning.title")}
          link={{
            label: t("home.learning.open"),
            onClick: () => onNavigate("vocabulary"),
          }}
        >
          <div className="flex items-baseline gap-4">
            <p className="text-[13px] text-ink-2">
              <span className="text-[22px] font-semibold tracking-[-0.02em] text-text-strong tabular-nums">
                {applied.length + ownWords.length}
              </span>{" "}
              {t("home.learning.words", {
                count: applied.length + ownWords.length,
              })}
            </p>
            <p className="text-[13px] text-ink-2">
              <span className="text-[22px] font-semibold tracking-[-0.02em] text-logo-primary tabular-nums">
                {active}
              </span>{" "}
              {t("home.learning.active", { count: active })}
            </p>
          </div>
          {words.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {words.map(({ word, active }) => (
                <li
                  key={word}
                  className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${
                    active
                      ? "bg-logo-primary/15 text-logo-primary"
                      : "bg-surface-raised text-text"
                  }`}
                >
                  {word}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-ink-3">{t("home.learning.empty")}</p>
          )}
          <label className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3 text-[13px] text-text">
            <span id="home-learn">
              {t("settings.advanced.learning.toggle.label")}
            </span>
            <Switch
              checked={getSetting("learn_from_corrections") ?? true}
              onChange={(on) => updateSetting("learn_from_corrections", on)}
              disabled={isUpdating("learn_from_corrections")}
              ariaLabelledBy="home-learn"
            />
          </label>
        </Panel>

        <Panel
          title={t("home.engine.title")}
          link={{
            label: t("home.engine.manage"),
            onClick: () => onNavigate("models"),
          }}
        >
          {/* The model, its state (the dot) and the switcher in one. */}
          <div className="text-[17px] leading-[1.3] font-semibold tracking-[-0.01em] text-text-strong [&_span.truncate]:max-w-[230px]">
            <ModelSelector />
          </div>
          {languages.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {languages.map((code) => (
                <li
                  key={code}
                  className="rounded-[6px] border border-line-strong px-2 py-0.5 text-xs text-ink-2"
                >
                  {languageName(code, i18n.language)}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title={t("home.last.title")}
        link={{
          label: t("home.last.all"),
          onClick: () => onNavigate("history"),
        }}
      >
        {lastText ? (
          <div className="flex items-start gap-3">
            <p className="line-clamp-3 flex-1 text-[15px] leading-[1.55] text-text-strong select-text">
              {lastText}
            </p>
            <button
              type="button"
              onClick={copy}
              aria-label={t("home.last.copy")}
              title={t("home.last.copy")}
              className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-[9px] text-ink-2 transition-colors hover:bg-line hover:text-text-strong"
            >
              {copied ? (
                <Check width={15} height={15} className="text-moss" />
              ) : (
                <Copy width={15} height={15} />
              )}
            </button>
          </div>
        ) : (
          <p className="text-[13px] text-ink-3">{t("home.last.empty")}</p>
        )}
      </Panel>
    </div>
  );
};
