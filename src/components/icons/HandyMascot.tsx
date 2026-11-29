// Provisional illustration for onboarding: a microphone in a speech bubble.
// Component name kept from upstream Handy (merge-friendly); Handy's mascot
// artwork is not used.
const HandyMascot = ({ className = "" }: { className?: string }) => {
  return (
    <svg
      viewBox="0 0 151 165"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M20 18h111a12 12 0 0 1 12 12v78a12 12 0 0 1-12 12H70l-30 28v-28H20a12 12 0 0 1-12-12V30a12 12 0 0 1 12-12Z"
        className="fill-background stroke-text"
        strokeWidth="6"
        strokeLinejoin="round"
      />
      <rect
        x="63"
        y="36"
        width="25"
        height="44"
        rx="12.5"
        className="stroke-text"
        strokeWidth="6"
      />
      <path
        d="M52 70a23.5 23.5 0 0 0 47 0M75.5 94v8"
        className="stroke-text"
        strokeWidth="6"
        strokeLinecap="round"
      />
    </svg>
  );
};

export default HandyMascot;
