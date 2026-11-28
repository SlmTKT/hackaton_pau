import type { Course, GradeItem } from "../data/types.js";
import { letterFor } from "./gpa.js";
import type { Letter } from "../data/types.js";

export interface WhatIfResult {
  courseCode: string;
  courseName: string;
  items: { title: string; weight: number; score: number | null; maxScore: number; hypothetical: boolean }[];
  coveredWeight: number;
  totalWeight: number;
  missing: string[];
  projectedAverage: number | null;
  letter: Letter | null;
  passMark: number;
  passes: boolean | null;
}

/**
 * Projects the course average if the student scored `hypothetical[title]` on the named items
 * (case-insensitive titles). Items with neither a real nor a hypothetical score are listed
 * in `missing`; the average then covers only the scored weight, and `passes` is null.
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
  const rows = items.map((i) => {
    const hyp = overrides.has(i.id);
    return { title: i.title, weight: i.weight, maxScore: i.maxScore, score: hyp ? overrides.get(i.id)! : i.score, hypothetical: hyp };
  });
  const scored = rows.filter((r) => r.score !== null);
  const coveredWeight = scored.reduce((s, r) => s + r.weight, 0);
  const totalWeight = rows.reduce((s, r) => s + r.weight, 0);
  const avg = coveredWeight > 0
    ? scored.reduce((s, r) => s + ((r.score as number) / r.maxScore) * 100 * r.weight, 0) / coveredWeight
    : null;
  const projectedAverage = avg === null ? null : Math.round(avg * 10) / 10;
  const complete = coveredWeight === totalWeight;
  return {
    courseCode: course.code, courseName: course.name, items: rows, coveredWeight, totalWeight,
    missing: rows.filter((r) => r.score === null).map((r) => r.title),
    projectedAverage,
    letter: projectedAverage === null ? null : letterFor(projectedAverage),
    passMark: course.passMark,
    passes: complete && projectedAverage !== null ? projectedAverage >= course.passMark : null,
  };
}
