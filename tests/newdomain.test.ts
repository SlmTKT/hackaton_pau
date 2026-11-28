import { describe, it, expect } from "vitest";
import { whatIfGrade } from "../src/domain/whatif.js";
import { gpa, letterFor, isPassing } from "../src/domain/gpa.js";
import { freeGaps } from "../src/domain/freetime.js";
import type { Course, GradeItem } from "../src/data/types.js";

const course: Course = { id: 1, code: "MAT101", name: "Calculus I", term: "t", absenceLimit: 4, passMark: 50 };
const items: GradeItem[] = [
  { id: 1, title: "Midterm 1", kind: "exam", weight: 30, maxScore: 100, isFinal: false, score: 45 },
  { id: 2, title: "Quiz 1", kind: "quiz", weight: 10, maxScore: 100, isFinal: false, score: 60 },
  { id: 3, title: "Homework", kind: "assignment", weight: 20, maxScore: 100, isFinal: false, score: null },
  { id: 4, title: "Final", kind: "exam", weight: 40, maxScore: 100, isFinal: true, score: null },
];

describe("whatIfGrade", () => {
  it("projects the full average when every item is scored", () => {
    const r = whatIfGrade(course, items, [{ item: "final", score: 70 }, { item: "Homework", score: 80 }]);
    // (45*30 + 60*10 + 80*20 + 70*40) / 100 = 63.5
    expect(r.projectedAverage).toBe(63.5);
    expect(r.letter).toBe("DC");
    expect(r.passes).toBe(true);
    expect(r.missing).toEqual([]);
  });
  it("assumes the current average for unscored items, like get_my_grades", () => {
    const r = whatIfGrade(course, items, [{ item: "Final", score: 70 }]);
    // Homework assumed at current average 48.75: (1350 + 600 + 975 + 2800) / 100 = 57.25
    expect(r.missing).toEqual(["Homework"]);
    expect(r.assumedPercent).toBe(48.8);
    expect(r.coveredWeight).toBe(80);
    expect(r.projectedAverage).toBe(57.3);
    expect(r.passes).toBe(true);
  });
  it("agrees with requiredOnFinal: scoring exactly that on the final just passes", () => {
    // summarizeGrades says 51.9 is needed on the final with Homework at the current average.
    const just = whatIfGrade(course, items, [{ item: "Final", score: 51.9 }]);
    const below = whatIfGrade(course, items, [{ item: "Final", score: 51.8 }]);
    expect(just.passes).toBe(true);
    expect(below.passes).toBe(false);
  });
  it("rejects unknown items and out-of-range scores", () => {
    expect(() => whatIfGrade(course, items, [{ item: "Midterm 9", score: 1 }])).toThrow(/Items: Midterm 1, Quiz 1, Homework, Final/);
    expect(() => whatIfGrade(course, items, [{ item: "Final", score: 120 }])).toThrow(/between 0 and 100/);
  });
});

describe("gpa", () => {
  it("weights by credits on the 4.0 scale", () => {
    expect(gpa([{ credits: 3, letter: "AA" }, { credits: 2, letter: "CC" }])).toBe(3.2);
    expect(gpa([])).toBeNull();
  });
  it("maps averages to letters and passing", () => {
    expect(letterFor(90)).toBe("AA");
    expect(letterFor(64.9)).toBe("DC");
    expect(letterFor(49.9)).toBe("FD");
    expect(isPassing("DD")).toBe(true);
    expect(isPassing("FD")).toBe(false);
  });
});

describe("freeGaps", () => {
  const t = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 30, h, m));
  it("finds gaps around overlapping busy blocks and drops short ones", () => {
    const gaps = freeGaps(t(8), t(18), [
      { start: t(10), end: t(12), label: "a" },
      { start: t(11), end: t(13), label: "b" },
      { start: t(13, 20), end: t(15), label: "c" },
    ]);
    expect(gaps.map((g) => [g.start.getUTCHours(), g.minutes])).toEqual([[8, 120], [15, 180]]);
  });
  it("returns the whole day when nothing is scheduled", () => {
    expect(freeGaps(t(8), t(18), [])[0].minutes).toBe(600);
  });
});
