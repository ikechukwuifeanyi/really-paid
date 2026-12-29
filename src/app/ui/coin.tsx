export type Fill = "full" | "half" | "part" | "open";

/** The two parts of our mark: what was ordered stands, and the money rises to meet it. */
const STANDS =
  "M3 19.6V5.2A2.200 2.200 0 0 1 5.200 3h8.300a7.500 7.500 0 0 1 7.200 9.600A9.900 9.900 0 0 0 11.100 21H4.400A1.400 1.400 0 0 1 3 19.600Z";
const RISES = "M13 21a7.800 7.800 0 0 1 7.800-6.700h.2v4.500A2.200 2.200 0 0 1 18.800 21Z";

/**
 * How sure we are, or how much is paid. Full: both parts are there, with a tick. Half: a note that says so.
 * Part: filled to the middle. Open: only the outline of what could be.
 */
export const Coin = ({ fill, tone, large }: { fill: Fill; tone: string; large?: boolean }) => (
  <svg viewBox="0 0 24 24" className={`coin ${tone}${large ? " large" : ""}`} aria-hidden="true">
    <Parts fill={fill} />
  </svg>
);

export const Parts = ({ fill }: { fill: Fill }) => (
  <>
    {fill === "open" ? (
      <path
        d="M3.900 19V5.400a1.500 1.500 0 0 1 1.500-1.500h8.100a6.600 6.600 0 0 1 6.500 7.900A10.800 10.800 0 0 0 10.300 20.100H5A1.100 1.100 0 0 1 3.900 19Z"
        className="edge"
      />
    ) : (
      <path d={STANDS} className={fill === "full" ? "fill" : "pale"} />
    )}
    <path
      d={RISES}
      className={`rise ${fill === "full" ? "lite" : fill === "half" ? "fill" : "pale"}`}
    />
    {fill === "full" && (
      <path d="m6.700 10.600 2.900 2.900 5.500-6" className="tick" pathLength="1" />
    )}
    {fill === "half" && <path d="M7 7.900h6.500M7 11.600h4" className="says" />}
    {fill === "part" && (
      <path
        d="M3 12h11.600A10 10 0 0 0 11.100 21H4.400A1.400 1.400 0 0 1 3 19.600Z"
        className="fill"
      />
    )}
  </>
);
