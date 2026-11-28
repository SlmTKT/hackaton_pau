import type { Course, SessionRecord } from "../data/types.js";
import { PARTIAL_WEIGHT, AT_RISK_THRESHOLD } from "../config.js";

export interface AttendanceSummary {
  courseCode: string;
  courseName: string;
  sessionsSoFar: number;
  attended: number;
  partial: number;
  missed: number;
  absenceLimit: number;
  missedEquivalent: number;
  remainingAllowed: number;
  atRisk: boolean;
  sessions: { startsAt: string; status: "attended" | "partial" | "missed" }[];
}

export function summarizeAttendance(course: Course, sessions: SessionRecord[], now: Date): AttendanceSummary {
  const past = sessions
    .filter((s) => new Date(s.startsAt).getTime() <= now.getTime())
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
    .map((s) => ({ startsAt: s.startsAt, status: s.status ?? ("missed" as const) }));
  const count = (st: string) => past.filter((s) => s.status === st).length;
  const attended = count("attended");
  const partial = count("partial");
  const missed = count("missed");
  const missedEquivalent = missed + PARTIAL_WEIGHT * partial;
  const remainingAllowed = course.absenceLimit - missedEquivalent;
  return {
    courseCode: course.code,
    courseName: course.name,
    sessionsSoFar: past.length,
    attended,
    partial,
    missed,
    absenceLimit: course.absenceLimit,
    missedEquivalent,
    remainingAllowed,
    atRisk: remainingAllowed <= AT_RISK_THRESHOLD,
    sessions: past,
  };
}
