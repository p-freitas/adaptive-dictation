// The Adaptive Dictation wordmark: the mark and the name. File and component
// names are kept from upstream Handy (merge-friendly). To rename the app,
// change the text here (see docs/UPSTREAM.md, "Renaming").
import HandyHand from "./HandyHand";

const HandyTextLogo = ({ className = "" }: { className?: string }) => (
  <div
    className={`flex items-center gap-2 select-none ${className}`}
    role="img"
    aria-label="Adaptive Dictation"
  >
    <HandyHand width={24} height={24} className="shrink-0" />
    {/* eslint-disable-next-line i18next/no-literal-string */}
    <span className="text-[16px] font-semibold tracking-[-0.02em] text-text-strong">
      Adaptive Dictation
    </span>
  </div>
);

export default HandyTextLogo;
