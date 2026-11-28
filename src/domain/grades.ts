import type { Course, GradeItem } from "../data/types.js";

export interface GradeSummary {
  courseCode: string;
  courseName: string;
  items: { title: string; kind: string; weight: number; score: number | null; maxScore: number; percent: number | null }[];
  gradedWeight: number;
  ungradedWeight: number;
  currentAverage: number | null;
  target: number;
  requiredOnFinal: number | null;
  finalStatus: "needed" | "already_reached" | "out_of_reach" | "final_graded" | "no_final";
}

const round1 = (n: number) => Math.round(n * 10) / 10;
// Round up to 1 dp, ignoring floating-point noise below 1e-9.
const ceil1 = (n: number) => Math.ceil(n * 10 - 1e-9) / 10;

export function summarizeGrades(course: Course, items: GradeItem[], target: number = course.passMark): GradeSummary {
  const rows = items.map((i) => ({
    title: i.title,
    kind: i.kind,
    weight: i.weight,
    score: i.score,
    maxScore: i.maxScore,
    percent: i.score === null ? null : (i.score / i.maxScore) * 100,
  }));
  const graded = items.filter((i) => i.score !== null);
  const gradedWeight = graded.reduce((s, i) => s + i.weight, 0);
  const ungradedWeight = items.reduce((s, i) => s + i.weight, 0) - gradedWeight;
  const mean =
    gradedWeight > 0
      ? graded.reduce((s, i) => s + ((i.score as number) / i.maxScore) * 100 * i.weight, 0) / gradedWeight
      : null;
  const base = {
    courseCode: course.code,
    courseName: course.name,
    items: rows,
    gradedWeight,
    ungradedWeight,
    currentAverage: mean === null ? null : round1(mean),
    target,
  };

  const final = items.find((i) => i.isFinal);
  if (!final) return { ...base, requiredOnFinal: null, finalStatus: "no_final" };
  if (final.score !== null) return { ...base, requiredOnFinal: null, finalStatus: "final_graded" };

  const A = mean ?? target;
  const Wo = ungradedWeight - final.weight;
  const x = (target * 100 - A * (gradedWeight + Wo)) / final.weight;
  if (x <= 0) return { ...base, requiredOnFinal: 0, finalStatus: "already_reached" };
  if (x > 100) return { ...base, requiredOnFinal: round1(x), finalStatus: "out_of_reach" };
  return { ...base, requiredOnFinal: ceil1(x), finalStatus: "needed" };
}
