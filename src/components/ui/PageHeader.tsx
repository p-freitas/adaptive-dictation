import React from "react";

interface PageHeaderProps {
  title: string;
  description?: string;
  /** Actions across from the title, such as History's buttons. */
  children?: React.ReactNode;
}

/** A page's title, with what the page is for under it. */
export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  children,
}) => (
  <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-1 pt-2">
    <div className="min-w-0 flex-[1_1_320px]">
      <h1 className="text-[26px] leading-[1.15] font-semibold tracking-[-0.025em] text-text-strong">
        {title}
      </h1>
      {description && (
        <p className="mt-1 text-[14px] leading-[1.5] text-ink-2">
          {description}
        </p>
      )}
    </div>
    {children && (
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    )}
  </header>
);
