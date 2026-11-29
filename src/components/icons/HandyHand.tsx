// Provisional Adaptive Dictation mark (a waveform). File and component names
// are kept from upstream Handy to keep merges simple; Handy's hand artwork is
// not used.
const HandyHand = ({
  width,
  height,
}: {
  width?: number | string;
  height?: number | string;
  // The sidebar passes a className for its icons; the mark ignores it.
  className?: string;
}) => (
  <svg
    width={width || 126}
    height={height || 135}
    viewBox="0 0 24 24"
    fill="none"
    className="stroke-text"
    strokeWidth="2.2"
    strokeLinecap="round"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4" />
  </svg>
);

export default HandyHand;
