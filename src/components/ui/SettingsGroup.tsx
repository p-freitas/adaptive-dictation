import React from "react";

interface SettingsGroupProps {
  title?: string;
  description?: string;
  children: React.ReactNode;
}

/** A group of settings: its name in a column on the left, the rows on the right. */
export const SettingsGroup: React.FC<SettingsGroupProps> = ({
  title,
  description,
  children,
}) => {
  const rows = (
    <div className="bg-surface rounded-[14px] overflow-visible">
      <div className="divide-y divide-line">{children}</div>
    </div>
  );
  if (!title && !description) return rows;

  return (
    <section className="grid grid-cols-[112px_minmax(0,1fr)] gap-5 max-[620px]:grid-cols-1">
      <div className="pt-3">
        {title && (
          <h2 className="text-[14px] font-semibold text-text-strong">
            {title}
          </h2>
        )}
        {description && (
          <p className="text-xs text-ink-3 mt-1">{description}</p>
        )}
      </div>
      {rows}
    </section>
  );
};
