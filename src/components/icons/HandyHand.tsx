// The Adaptive Dictation mark: two sound bars that end in a text cursor,
// speech turning into writing. File and component names are kept from
// upstream Handy to keep merges simple.
const HandyHand = ({
  width,
  height,
  className,
}: {
  width?: number | string;
  height?: number | string;
  className?: string;
}) => (
  <svg
    width={width || 24}
    height={height || 24}
    viewBox="0 0 24 24"
    fill="none"
    strokeLinecap="round"
    className={className}
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M4 9.5v5M9 5.5v13"
      className="stroke-text-strong"
      strokeWidth="2.6"
    />
    <path
      d="M16 3.5v17M13.2 3.5h5.6M13.2 20.5h5.6"
      className="stroke-logo-primary"
      strokeWidth="2.6"
    />
  </svg>
);

export default HandyHand;
