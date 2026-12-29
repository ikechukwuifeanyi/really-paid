/**
 * Our own drawings, one idea in each: clean lines, a soft tint for depth, our green on the one thing
 * that matters, and a line for it to stand on. They stand only where a screen would be empty. Their
 * colours come from the styles, so they follow light and dark.
 */
import type { ReactNode } from "react";
import { type Fill, Parts } from "./coin.tsx";

const Drawing = ({ box, children }: { box: string; children: ReactNode }) => (
  <svg viewBox={box} className="drawing" aria-hidden="true">
    {children}
  </svg>
);
const Sign = ({ at: [x, y], size, fill }: { at: [number, number]; size: number; fill: Fill }) => (
  <g transform={`translate(${x} ${y}) scale(${size / 24})`} className="d-sign">
    <Parts fill={fill} />
  </g>
);
const SLIP =
  "M0 3a3 3 0 0 1 3-3h56a3 3 0 0 1 3 3v83l-7.750-6-7.750 6-7.750-6-7.750 6-7.750-6-7.750 6-7.750-6L0 86z";

/** The tray is empty, and what was in it is proven. */
export const Settled = () => (
  <Drawing box="0 0 240 150">
    <path d="M24 134h192" className="d-line" />
    <path
      d="M62 86h30l7 14h42l7-14h30l12 26v16a6 6 0 0 1-6 6H56a6 6 0 0 1-6-6v-16z"
      className="d-paper"
    />
    <path d="M62 86 50 112M178 86l12 26M64 121h112" className="d-thin" />
    <Sign at={[94, 26]} size={52} fill="full" />
    <path
      d="M198 134c0-14 4-20 12-24 1 10-2 19-12 24M198 134c0-9-3-15-9-18-1 8 2 14 9 18"
      className="d-leaf"
    />
  </Drawing>
);

/** A card machine that waits. */
export const NoMoney = () => (
  <Drawing box="0 0 240 150">
    <path d="M24 134h192" className="d-line" />
    <path d="M70 40V20h40v20" className="d-back" />
    <path d="M78 28h24" className="d-thin" />
    <rect x="58" y="38" width="64" height="96" rx="10" className="d-paper" />
    <rect x="67" y="48" width="46" height="26" rx="4" className="d-tint" />
    <path d="M75 61h16" className="d-thin" />
    <path d="M73 87h.01M90 87h.01M107 87h.01M73 100h.01M90 100h.01M107 100h.01" className="d-dot" />
    <rect x="80" y="113" width="20" height="10" rx="5" className="d-key" />
    <path d="M178 60c-14-4-32 0-42 12" className="d-dots" />
    <path d="m135 62 1 11 10-3" className="d-thin" />
    <g transform="translate(160 66) rotate(8)">
      <rect width="52" height="32" rx="5" className="d-waits" />
      <circle cx="26" cy="16" r="6.500" className="d-waits" />
    </g>
  </Drawing>
);

/** What a customer writes, on its way to a clean slip. */
export const NoOrders = () => (
  <Drawing box="0 0 240 150">
    <path d="M24 134h192" className="d-line" />
    <rect x="48" y="26" width="60" height="108" rx="11" className="d-paper" />
    <path d="M71 34h14" className="d-thin" />
    <path d="M56 46h30a5 5 0 0 1 5 5v7a5 5 0 0 1-5 5H56z" className="d-tint" />
    <path d="M62 54.500h20" className="d-thin" />
    <path d="M100 70H72a5 5 0 0 0-5 5v7a5 5 0 0 0 5 5h28z" className="d-key" />
    <path d="M56 94h36a5 5 0 0 1 5 5v7a5 5 0 0 1-5 5H56z" className="d-tint" />
    <path d="M62 102.500h26" className="d-thin" />
    <path d="M116 78c10-12 20-13 30-6" className="d-dots" />
    <path d="m141 64 5 8-9 2" className="d-thin" />
    <g transform="translate(152 46) rotate(3)">
      <path d={SLIP} className="d-paper" />
      <path d="M10 14h22M10 28h30M10 40h20M48 28h5M46 40h7" className="d-thin" />
      <path d="M10 54h43" className="d-dots" />
      <path d="M36 66h17" className="d-sum" />
    </g>
  </Drawing>
);

/** Looked for, and not there. */
export const Lost = () => (
  <Drawing box="0 0 240 150">
    <path d="M24 134h192" className="d-line" />
    <g transform="translate(70 28) scale(1.250)">
      <path d={SLIP} className="d-waits" />
      <path d="M10 14h22M10 28h16" className="d-thin" />
    </g>
    <circle cx="138" cy="78" r="29" className="d-paper" />
    <circle cx="138" cy="78" r="22" className="d-tint" />
    <path d="M128 70a11 11 0 0 1 9-7" className="d-thin" />
    <path d="m160 100 24 25" className="d-handle" />
  </Drawing>
);

/** For the co-pilot: it reads the slip for you. */
export const Reads = () => (
  <Drawing box="0 0 150 96">
    <path d="M12 88h126" className="d-line" />
    <path
      d="M34 14h54a7 7 0 0 1 7 7v36a7 7 0 0 1-7 7H48L34 76V64a7 7 0 0 1-7-7V21a7 7 0 0 1 7-7z"
      className="d-paper"
    />
    <path d="M40 29h40M40 40h28M40 51h34" className="d-thin" />
    <Sign at={[84, 42]} size={36} fill="full" />
  </Drawing>
);
