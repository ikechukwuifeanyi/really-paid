/** Where the co-pilot is, remembered in this browser so that a new page starts as the last one was. */
export const DOCKS = ["left", "right", "float"] as const;
export type Dock = (typeof DOCKS)[number];
export type Place = { dock: Dock; open: boolean };

/** A cookie can hold anything, so anything odd is the usual place, closed. */
export function readPlace(text: string | undefined): Place {
  const [dock, open] = (text ?? "").split(".");
  return { dock: DOCKS.find((one) => one === dock) ?? "right", open: open === "open" };
}
export const writePlace = ({ dock, open }: Place) => `${dock}.${open ? "open" : "closed"}`;

export type Spot = { x: number; y: number };
/** Keeps all of a floating panel inside the window, also after the window becomes smaller. */
export const inside = (spot: Spot, size: Spot, room: Spot, edge = 8): Spot => ({
  x: Math.max(edge, Math.min(spot.x, room.x - size.x - edge)),
  y: Math.max(edge, Math.min(spot.y, room.y - size.y - edge)),
});
