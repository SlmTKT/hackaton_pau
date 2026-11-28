import { describe, it, expect } from "vitest";
import { summarizeAttendance } from "../src/domain/attendance.js";
import { summarizeGrades } from "../src/domain/grades.js";
import { resolveCourse } from "../src/domain/courses.js";
import type { Course, GradeItem, SessionRecord } from "../src/data/types.js";

const NOW = new Date("2026-11-28T12:00:00Z");
const course = (over: Partial<Course> = {}): Course => ({
  id: 1, code: "FIZ101", name: "Physics I", term: "2026-fall", absenceLimit: 6, passMark: 50, ...over,
});
const past = (d: number, status: SessionRecord["status"], id = d): SessionRecord => ({
  sessionId: id, startsAt: new Date(NOW.getTime() - d * 86400000).toISOString(), status,
});
const future = (d: number): SessionRecord => ({
  sessionId: 100 + d, startsAt: new Date(NOW.getTime() + d * 86400000).toISOString(), status: null,
});
const sessions: SessionRecord[] = [
  past(1, "missed"), past(2, "missed"), past(3, "missed"), past(4, "partial"),
  past(5, null), past(6, "attended"), past(7, "attended"),
  future(1), future(2), future(3), future(4), future(5),
];

describe("summarizeAttendance", () => {
  it("counts null past as missed and ignores future", () => {
    const s = summarizeAttendance(course(), sessions, NOW);
    expect(s.sessionsSoFar).toBe(7);
    expect(s.attended).toBe(2);
    expect(s.missed).toBe(4);
    expect(s.partial).toBe(1);
    expect(s.missedEquivalent).toBe(4.5);
    expect(s.remainingAllowed).toBe(1.5);
    expect(s.atRisk).toBe(false);
    expect(s.sessions).toHaveLength(7);
    expect(s.sessions.find((x) => (x.status as unknown) === null)).toBeUndefined();
  });
  it("is at risk with limit 4", () => {
    const s = summarizeAttendance(course({ absenceLimit: 4 }), sessions, NOW);
    expect(s.remainingAllowed).toBe(-0.5);
    expect(s.atRisk).toBe(true);
  });
});

const item = (id: number, weight: number, score: number | null, isFinal = false): GradeItem => ({
  id, title: `i${id}`, kind: isFinal ? "final" : "other", weight, maxScore: 100, isFinal, score,
});

describe("summarizeGrades", () => {
  it("needed rounds up", () => {
    const g = summarizeGrades(course(), [item(1, 30, 45), item(2, 10, 60), item(3, 20, null), item(4, 40, null, true)], 50);
    expect(g.currentAverage).toBe(48.8);
    expect(g.requiredOnFinal).toBe(51.9);
    expect(g.finalStatus).toBe("needed");
    expect(g.gradedWeight).toBe(40);
    expect(g.ungradedWeight).toBe(60);
  });
  it("does not round up float drift", () => {
    // x = (5000 - 80*50... ) construct x=51.8 exactly-ish: graded 40 weight at 48.5 -> (5000-1940)/40... use 60 graded
    const g = summarizeGrades(course(), [item(1, 60, 48.8), item(2, 40, null, true)], 50);
    // A=48.8, x=(5000-48.8*60)/40 = 51.8
    expect(g.requiredOnFinal).toBe(51.8);
  });
  it("nothing graded", () => {
    const g = summarizeGrades(course(), [item(1, 60, null), item(2, 40, null, true)], 50);
    expect(g.currentAverage).toBeNull();
    expect(g.requiredOnFinal).toBe(50);
  });
  it("already reached", () => {
    const g = summarizeGrades(course(), [item(1, 60, 100), item(2, 40, null, true)], 50);
    expect(g.finalStatus).toBe("already_reached");
    expect(g.requiredOnFinal).toBe(0);
  });
  it("out of reach", () => {
    const g = summarizeGrades(course(), [item(1, 60, 0), item(2, 40, null, true)], 50);
    expect(g.finalStatus).toBe("out_of_reach");
    expect(g.requiredOnFinal).toBe(125);
  });
  it("final graded", () => {
    const g = summarizeGrades(course(), [item(1, 60, 50), item(2, 40, 70, true)], 50);
    expect(g.finalStatus).toBe("final_graded");
    expect(g.requiredOnFinal).toBeNull();
    expect(g.currentAverage).toBe(58);
  });
  it("no final", () => {
    const g = summarizeGrades(course(), [item(1, 100, 50)], 50);
    expect(g.finalStatus).toBe("no_final");
    expect(g.requiredOnFinal).toBeNull();
  });
  it("defaults target to course pass mark", () => {
    const g = summarizeGrades(course({ passMark: 60 }), [item(1, 60, 0), item(2, 40, null, true)]);
    expect(g.target).toBe(60);
  });
});

describe("resolveCourse", () => {
  const courses = [course(), course({ id: 2, code: "MAT101", name: "Calculus" })];
  it("matches code and name", () => {
    expect(resolveCourse(courses, "fiz101")).toEqual([courses[0]]);
    expect(resolveCourse(courses, "physics")).toEqual([courses[0]]);
    expect(resolveCourse(courses)).toEqual(courses);
  });
  it("errors when not enrolled", () => {
    expect(resolveCourse(courses, "TAR201")).toEqual({ error: "You are not enrolled in a course matching 'TAR201'." });
  });
});
