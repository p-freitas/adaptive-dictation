// Onboarding illustration: the app's mark on a raised tile. Component name
// kept from upstream Handy (merge-friendly).
const HandyMascot = ({ className = "" }: { className?: string }) => (
  <svg
    viewBox="0 0 151 165"
    className={className}
    fill="none"
    strokeLinecap="round"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <rect
      x="8"
      y="15"
      width="135"
      height="135"
      rx="34"
      className="fill-surface-raised"
    />
    <path
      d="M45 72v21M66 55v55"
      className="stroke-text-strong"
      strokeWidth="11"
    />
    <path
      d="M96 46v73M84 46h24M84 119h24"
      className="stroke-logo-primary"
      strokeWidth="11"
    />
  </svg>
);

export default HandyMascot;
