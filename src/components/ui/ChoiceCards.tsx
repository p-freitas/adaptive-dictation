import React from "react";

interface ChoiceCardsProps<T extends string> {
  options: { value: T; label: string; description?: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Names the group for assistive tech. */
  label: string;
  disabled?: boolean;
}

/** Choices that need a sentence each, as cards in a column. */
export const ChoiceCards = <T extends string>({
  options,
  value,
  onChange,
  label,
  disabled = false,
}: ChoiceCardsProps<T>) => (
  <div role="radiogroup" aria-label={label} className="grid gap-2">
    {options.map((option) => {
      const picked = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={picked}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={`grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-0.5 rounded-[12px] border px-3 py-2.5 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            picked
              ? "border-logo-primary bg-logo-primary/10"
              : "border-line bg-background hover:border-line-strong"
          }`}
        >
          <span
            aria-hidden="true"
            className={`size-3 translate-y-px rounded-full border-2 ${picked ? "border-logo-primary bg-logo-primary" : "border-line-strong"}`}
          />
          <span className="text-[13px] font-semibold text-text-strong">
            {option.label}
          </span>
          {option.description && (
            <span className="col-start-2 text-xs leading-[1.45] text-ink-2">
              {option.description}
            </span>
          )}
        </button>
      );
    })}
  </div>
);
