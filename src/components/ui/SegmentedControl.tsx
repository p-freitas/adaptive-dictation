import React from "react";

interface SegmentedControlProps<T extends string> {
  options: { value: T; label: React.ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  /** Names the group for assistive tech. */
  label: string;
  disabled?: boolean;
}

/** A few mutually exclusive choices side by side, the picked one raised. */
export const SegmentedControl = <T extends string>({
  options,
  value,
  onChange,
  label,
  disabled = false,
}: SegmentedControlProps<T>) => (
  <div
    role="radiogroup"
    aria-label={label}
    className={`inline-flex self-start items-center gap-0.5 rounded-[10px] bg-background p-[3px] ${disabled ? "opacity-50" : ""}`}
  >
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
          className={`h-7 cursor-pointer rounded-[8px] px-3 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed ${
            picked
              ? "bg-surface-raised text-text-strong shadow-[0_1px_0_0_var(--color-line-strong)_inset]"
              : "text-ink-2 hover:text-text-strong"
          }`}
        >
          {option.label}
        </button>
      );
    })}
  </div>
);
