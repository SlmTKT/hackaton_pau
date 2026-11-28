import type { Course, GradeItem } from "../data/types.js";
import { letterFor } from "./gpa.js";
import type { Letter } from "../data/types.js";

export interface WhatIfResult {
  courseCode: string;
  courseName: string;
  items: { title: string; weight: number; score: number | null; maxScore: number; hypothetical: boolean; assumed: boolean }[];
  coveredWeight: number;
  totalWeight: number;
  /** Items with neither a real nor a what-if score; they are assumed to score the current average. */
  missing: string[];
  /** Current average used for the missing items (same assumption as get_my_grades); null if nothing is scored. */
  assumedPercent: number | null;
  projectedAverage: number | null;
  letter: Letter | null;
  passMark: number;
  passes: boolean | null;
}

/**
 * Projects the course average if the student scored `hypothetical[title]` on the named items
 * (case-insensitive titles). Items with neither a real nor a hypothetical score are listed in
 * `missing` and assumed to score the current average of the real grades, exactly like
 * get_my_grades does for requiredOnFinal, so both tools agree.
 * Throws an Error naming the valid titles when a title does not match.
 */
export function whatIfGrade(course: Course, items: GradeItem[], hypothetical: { item: string; score: number }[]): WhatIfResult {
  const byTitle = new Map(items.map((i) => [i.title.toLowerCase(), i]));
  const overrides = new Map<number, number>();
  for (const h of hypothetical) {
    const item = byTitle.get(h.item.trim().toLowerCase());
    if (!item) {
      throw new Error(`No grade item '${h.item}' in ${course.code}. Items: ${items.map((i) => i.title).join(", ")}.`);
    }
    if (h.score < 0 || h.score > item.maxScore) {
      throw new Error(`Score for '${item.title}' must be between 0 and ${item.maxScore}.`);
    }
    overrides.set(item.id, h.score);
  }
  const realGraded = items.filter((i) => i.score !== null);
  const realWeight = realGraded.reduce((s, i) => s + i.weight, 0);
  const pct = (score: number, max: number) => (score / max) * 100;
  // Current average of real grades; with none yet, the average of the what-if scores.
  const basis = realWeight > 0
    ? realGraded.map((i) => ({ w: i.weight, p: pct(i.score as number, i.maxScore) }))
    : items.filter((i) => overrides.has(i.id)).map((i) => ({ w: i.weight, p: pct(overrides.get(i.id)!, i.maxScore) }));
  const basisWeight = basis.reduce((s, x) => s + x.w, 0);
  const assumedPercent = basisWeight > 0 ? basis.reduce((s, x) => s + x.p * x.w, 0) / basisWeight : null;

  const rows = items.map((i) => {
    const hyp = overrides.has(i.id);
    const score = hyp ? overrides.get(i.id)! : i.score;
    const assumed = score === null && assumedPercent !== null;
    return {
      title: i.title, weight: i.weight, maxScore: i.maxScore, hypothetical: hyp, assumed,
      score: score ?? (assumed ? Math.round((assumedPercent! / 100) * i.maxScore * 10) / 10 : null),
      exact: score === null ? (assumedPercent === null ? null : (assumedPercent / 100) * i.maxScore) : score,
    };
  });
  const scored = rows.filter((r) => r.exact !== null);
  const coveredWeight = rows.filter((r) => !r.assumed && r.score !== null).reduce((s, r) => s + r.weight, 0);
  const totalWeight = rows.reduce((s, r) => s + r.weight, 0);
  const sw = scored.reduce((s, r) => s + r.weight, 0);
  const avg = sw > 0 ? scored.reduce((s, r) => s + pct(r.exact as number, r.maxScore) * r.weight, 0) / sw : null;
  const projectedAverage = avg === null ? null : Math.round(avg * 10) / 10;
  return {
    courseCode: course.code, courseName: course.name,
    items: rows.map(({ exact: _e, ...r }) => r), coveredWeight, totalWeight,
    missing: rows.filter((r) => r.assumed || r.score === null).map((r) => r.title),
    assumedPercent: assumedPercent === null ? null : Math.round(assumedPercent * 10) / 10,
    projectedAverage,
    letter: projectedAverage === null ? null : letterFor(projectedAverage),
    passMark: course.passMark,
    passes: avg !== null ? avg >= course.passMark : null,
  };
}
