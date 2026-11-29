// Provisional wordmark for Adaptive Dictation. File and component names are
// kept from upstream Handy (merge-friendly); Handy's wordmark is not used.
// To rename the app, change the text here (see docs/UPSTREAM.md, "Renaming").
const HandyTextLogo = ({
  width,
  height,
  className,
}: {
  width?: number;
  height?: number;
  className?: string;
}) => {
  return (
    <svg
      width={width}
      height={height}
      className={className}
      viewBox="0 0 300 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Adaptive Dictation"
    >
      <path
        d="M6 26v12M16 16v32M26 8v48M36 18v28M46 26v12"
        className="stroke-text"
        strokeWidth="6"
        strokeLinecap="round"
      />
      {/* eslint-disable-next-line i18next/no-literal-string */}
      <text x="62" y="30" className="fill-text" fontSize="25" fontWeight="700">
        Adaptive
      </text>
      {/* eslint-disable-next-line i18next/no-literal-string */}
      <text x="62" y="58" className="fill-text" fontSize="25" fontWeight="400">
        Dictation
      </text>
    </svg>
  );
};

export default HandyTextLogo;
