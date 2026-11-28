import type { Letter } from "../data/types.js";

/** Turkish 4.0 scale. */
export const LETTER_POINTS: Record<Letter, number> = {
  AA: 4.0, BA: 3.5, BB: 3.0, CB: 2.5, CC: 2.0, DC: 1.5, DD: 1.0, FD: 0.5, FF: 0,
};

/** Lower bound of each letter band on a 0-100 course average (demo campus policy). */
const BANDS: [number, Letter][] = [
  [90, "AA"], [85, "BA"], [80, "BB"], [75, "CB"], [65, "CC"], [58, "DC"], [50, "DD"], [40, "FD"], [0, "FF"],
];

export function letterFor(average: number): Letter {
  return BANDS.find(([min]) => average >= min)![1];
}

/** Lowest passing letter. */
export const PASS_LETTER: Letter = "DD";

export function isPassing(letter: Letter): boolean {
  return LETTER_POINTS[letter] >= LETTER_POINTS[PASS_LETTER];
}

/** Credit-weighted GPA rounded to 2 dp; null when there are no credits. */
export function gpa(rows: { credits: number; letter: Letter }[]): number | null {
  const credits = rows.reduce((s, r) => s + r.credits, 0);
  if (credits === 0) return null;
  const points = rows.reduce((s, r) => s + r.credits * LETTER_POINTS[r.letter], 0);
  return Math.round((points / credits) * 100) / 100;
}
