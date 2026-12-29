/** Light or dark, remembered in this browser. Without a choice it follows the device. */
export const THEMES = ["device", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** A cookie can hold anything, so anything odd is the same as no choice. */
export const readTheme = (text: string | undefined): Theme =>
  THEMES.find((one) => one === text) ?? "device";
/** The same as --panel in styles/tokens.css: a phone paints its own bar with it. */
export const BAR = { light: "#ffffff", dark: "#182318" };
