/** Colours he may choose, and ink that can be read on every one of them. */
import type { Settings } from "../contract/messages/api.ts";

/** The clear pastels he chose (round 6, S3), in their order; a pupil takes the next free one. */
export const PASTELS = ["#bde3fb", "#bff0da", "#fff2a3", "#ffd8b5", "#ddd0fa", "#b4ecec", "#ddf2ae", "#f6cdeb", "#c6d3fd", "#ffe5c9", "#cfe9c2", "#e9e3f9"] as const;
export type PartColour = keyof NonNullable<Settings["part_colours"]>;
export const PART_COLOURS: Readonly<Record<PartColour, string>> = { button: "#ffc61a", plate: "#f8fbfb", paper: "#ffffff", bench: "#9fbfc1" };
const DARK = "#10201f", LIGHT = "#f4faf8";

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); }
/** The ink that reads better; on a middle grey only plain black or white has 4.5 to 1. */
export function inkOn(ground: string): string {
  const best = (inks: readonly string[]): string => inks.reduce((a, b) => (contrast(b, ground) > contrast(a, ground) ? b : a));
  const ink = best([DARK, LIGHT]);
  return contrast(ink, ground) >= 4.5 ? ink : best(["#000000", "#ffffff"]);
}
export const mix = (a: string, b: string, share: number): string => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - share) + parseInt(b.slice(i, i + 2), 16) * share).toString(16).padStart(2, "0")).join("");

export function pupilColours(keys: readonly string[], own: Settings["pupil_colours"]): Map<string, string> {
  const made = new Map<string, string>(), free = PASTELS.filter((c) => !Object.values(own).includes(c));
  keys.forEach((k, i) => made.set(k, own[k] ?? free[i % free.length] ?? PASTELS[i % PASTELS.length]!));
  return made;
}
/** By day the part as he chose it; by night the bed and the bench go dark and keep their hue. */
export function partsAt(night: boolean, s: Settings): Record<PartColour, string> {
  const c = { ...PART_COLOURS, ...s.part_colours };
  return night ? { button: c.button, plate: mix(c.plate, "#33494b", 0.34), paper: mix(c.paper, "#172526", 0.88), bench: mix(c.bench, "#070d0e", 0.86) } : c;
}
/** A pastel in the dark turns grey; its hue is drawn out first, then the light taken away. */
const deep = (c: string): string => "#" + [1, 3, 5].map((i) => Math.round((parseInt(c.slice(i, i + 2), 16) / 255) ** 3.4 * 255).toString(16).padStart(2, "0")).join("");
export const bedAt = (night: boolean, colour: string): string => (night ? mix(deep(colour), "#14252a", 0.66) : colour);
/** A bed and the ink on it, for everything that stands on it. */
export const bedCss = (colour: string): Record<string, string> => ({ "--bed": colour, "--on-bed": inkOn(colour || "#bde3fb") });
