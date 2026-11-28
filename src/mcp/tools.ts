import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CampusDataSource } from "../data/source.js";
import type { Course } from "../data/types.js";
import { summarizeAttendance } from "../domain/attendance.js";
import { summarizeGrades } from "../domain/grades.js";
import { resolveCourse } from "../domain/courses.js";
import { DEFAULT_DEADLINE_WINDOW_DAYS } from "../config.js";
import { toIsoLocal, toLocalText } from "./time.js";
import { fail, ok, num, withStudent, readOnly, readWindow } from "./helpers.js";
import { registerCampusTools } from "./campusTools.js";

export function registerTools(server: McpServer, ds: CampusDataSource, now: () => Date): void {
  const pickCourses = (studentId: number, query?: string): Course[] | { error: string } =>
    resolveCourse(ds.listCourses(studentId), query);

  server.registerTool(
    "whoami",
    {
      title: "Who am I",
      description: "Show the signed-in student's name, student number and email.",
      inputSchema: {},
      outputSchema: {
        name: z.string(), studentNo: z.string(), email: z.string(), courseCount: z.number(),
      },
      annotations: readOnly,
    },
    withStudent((studentId) => {
      const s = ds.getStudent(studentId);
      if (!s) return fail("Not signed in.");
      const courseCount = ds.listCourses(studentId).length;
      return ok(`${s.name} (${s.studentNo}), ${s.email}, enrolled in ${courseCount} courses.`, {
        name: s.name, studentNo: s.studentNo, email: s.email, courseCount,
      });
    }),
  );

  server.registerTool(
    "list_my_courses",
    {
      title: "My courses",
      description: "List the courses the signed-in student is enrolled in.",
      inputSchema: {},
      outputSchema: {
        courses: z.array(z.object({ code: z.string(), name: z.string(), term: z.string() })),
      },
      annotations: readOnly,
    },
    withStudent((studentId) => {
      const courses = ds.listCourses(studentId).map((c) => ({ code: c.code, name: c.name, term: c.term }));
      const text = courses.length
        ? courses.map((c) => `${c.code} ${c.name} (${c.term})`).join("\n")
        : "You are not enrolled in any courses.";
      return ok(text, { courses });
    }),
  );

  server.registerTool(
    "get_my_attendance",
    {
      title: "My attendance",
      description:
        "Attendance so far for the signed-in student: missed/partial counts, absences left before the limit, and an at-risk flag. Optionally filter by course code or name.",
      inputSchema: {
        course: z.string().optional().describe("Course code or part of the name, e.g. FIZ101"),
        include_sessions: z.boolean().default(false).describe("Include the per-session list"),
      },
      outputSchema: {
        courses: z.array(
          z.object({
            courseCode: z.string(), courseName: z.string(), sessionsSoFar: z.number(),
            attended: z.number(), partial: z.number(), missed: z.number(),
            absenceLimit: z.number(), missedEquivalent: z.number(), remainingAllowed: z.number(),
            atRisk: z.boolean(),
            sessions: z.array(z.object({ startsAt: z.string(), status: z.string() })).optional(),
          }),
        ),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course?: string; include_sessions?: boolean }) => {
      const courses = pickCourses(studentId, args.course);
      if ("error" in courses) return fail(courses.error);
      const at = now();
      const lines: string[] = [];
      const summaries = courses.map((c) => {
        const { sessions, ...rest } = summarizeAttendance(c, ds.listSessions(studentId, c.id), at);
        lines.push(
          `${rest.courseCode} ${rest.courseName}: missed ${rest.missed}, partial ${rest.partial} of ${rest.sessionsSoFar} sessions so far; ${num(rest.remainingAllowed)} absences left${rest.atRisk ? " (AT RISK)" : ""}.`,
        );
        if (args.include_sessions) {
          for (const s of sessions) lines.push(`  ${toLocalText(new Date(s.startsAt))} ${s.status}`);
          return { ...rest, sessions: sessions.map((s) => ({ ...s, startsAt: toIsoLocal(new Date(s.startsAt)) })) };
        }
        return rest;
      });
      const text = lines.join("\n");
      return ok(text || "No courses.", { courses: summaries });
    }),
  );

  server.registerTool(
    "get_my_grades",
    {
      title: "My grades",
      description:
        "Grades for the signed-in student, the weighted average so far, and the score needed on the final to reach a target (defaults to the course pass mark). " +
        "requiredOnFinal assumes the other ungraded items (assumedItems) score the current average; requiredOnFinalIfOthersZero is the worst case where they score 0. " +
        "pointsSoFar is the weighted points already earned, which is a different number.",
      inputSchema: {
        course: z.string().optional().describe("Course code or part of the name"),
        target: z.number().min(0).max(100).optional().describe("Target overall grade, 0-100"),
      },
      outputSchema: {
        courses: z.array(
          z.object({
            courseCode: z.string(), courseName: z.string(),
            items: z.array(z.object({
              title: z.string(), kind: z.string(), weight: z.number(),
              score: z.number().nullable(), maxScore: z.number(), percent: z.number().nullable(),
            })),
            gradedWeight: z.number(), ungradedWeight: z.number(),
            currentAverage: z.number().nullable(), target: z.number(),
            requiredOnFinal: z.number().nullable(),
            pointsSoFar: z.number().nullable(),
            assumedItems: z.array(z.string()),
            requiredOnFinalIfOthersZero: z.number().nullable(),
            finalStatus: z.enum(["needed", "already_reached", "out_of_reach", "final_graded", "no_final"]),
          }),
        ),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course?: string; target?: number }) => {
      const courses = pickCourses(studentId, args.course);
      if ("error" in courses) return fail(courses.error);
      const summaries = courses.map((c) =>
        summarizeGrades(c, ds.listGradeItems(studentId, c.id), args.target),
      );
      const text = summaries
        .map((s) => {
          const avg = s.currentAverage === null ? "no grades yet" : `average ${num(s.currentAverage)}`;
          const fin = {
            needed: `need ${num(s.requiredOnFinal ?? 0)} on the final to reach ${num(s.target)}`,
            already_reached: `target ${num(s.target)} already reached`,
            out_of_reach: `target ${num(s.target)} is out of reach (would need ${num(s.requiredOnFinal ?? 0)} on the final)`,
            final_graded: "final already graded",
            no_final: "no final exam",
          }[s.finalStatus];
          const items = s.items.map(
            (i) => `  ${i.title} (${i.kind}, ${num(i.weight)}%): ${i.score === null ? "not graded" : `${num(i.score)}/${num(i.maxScore)}`}`,
          );
          const pts = s.pointsSoFar === null ? "" : ` Points so far: ${num(s.pointsSoFar)} of ${num(s.gradedWeight)}.`;
          const assume = s.assumedItems.length && (s.finalStatus === "needed" || s.finalStatus === "out_of_reach" || s.finalStatus === "already_reached")
            ? ` This assumes ${s.assumedItems.join(" and ")} at your current average; if they score 0, you would need ${num(s.requiredOnFinalIfOthersZero ?? 0)} on the final.`
            : "";
          return [`${s.courseCode} ${s.courseName}: ${avg}; ${fin}.${pts}${assume}`, ...items].join("\n");
        })
        .join("\n");
      return ok(text || "No courses.", { courses: summaries });
    }),
  );

  server.registerTool(
    "get_upcoming_deadlines",
    {
      title: "Upcoming deadlines",
      description:
        "Upcoming assignments, projects, exams and quizzes for the signed-in student. Defaults to the next 14 days. Date-only values mean start of day (from) or end of day (to) in campus time.",
      inputSchema: {
        from: z.string().optional().describe("ISO date or datetime; default now"),
        to: z.string().optional().describe("ISO date or datetime; default from + 14 days"),
        course: z.string().optional().describe("Course code or part of the name"),
        kind: z.enum(["assignment", "project", "exam", "quiz"]).optional(),
      },
      outputSchema: {
        from: z.string(), to: z.string(),
        deadlines: z.array(z.object({
          id: z.number(), courseCode: z.string(), courseName: z.string(), title: z.string(),
          kind: z.string(), dueAt: z.string(),
          location: z.string().nullable(), notes: z.string().nullable(),
        })),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { from?: string; to?: string; course?: string; kind?: string }) => {
      const w = readWindow(args, now(), DEFAULT_DEADLINE_WINDOW_DAYS);
      if ("error" in w) return fail(w.error);
      const { from, to } = w;

      let courseId: number | undefined;
      if (args.course !== undefined) {
        const courses = pickCourses(studentId, args.course);
        if ("error" in courses) return fail(courses.error);
        if (courses.length !== 1) {
          // name matched several courses: query each and merge
          const merged = courses
            .flatMap((c) => ds.listDeadlines(studentId, from.toISOString(), to.toISOString(), c.id, args.kind))
            .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id - b.id);
          return deadlineResult(from, to, merged);
        }
        courseId = courses[0].id;
      }
      const rows = ds.listDeadlines(studentId, from.toISOString(), to.toISOString(), courseId, args.kind);
      return deadlineResult(from, to, rows);
    }),
  );

  registerCampusTools(server, ds, now);
}

function deadlineResult(
  from: Date, to: Date,
  rows: ReturnType<CampusDataSource["listDeadlines"]>,
): CallToolResult {
  const deadlines = rows.map((d) => ({ ...d, dueAt: toIsoLocal(new Date(d.dueAt)) }));
  const text = rows.length
    ? rows
        .map((d) =>
          [`${toLocalText(new Date(d.dueAt))} · ${d.courseCode} · ${d.title} (${d.kind})`, d.location, d.notes]
            .filter((x): x is string => Boolean(x))
            .join(" · "),
        )
        .join("\n")
    : `No deadlines between ${toLocalText(from)} and ${toLocalText(to)}.`;
  return ok(text, { from: toIsoLocal(from), to: toIsoLocal(to), deadlines });
}
