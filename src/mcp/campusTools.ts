import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CampusDataSource } from "../data/source.js";
import type { Course, ExamEntry, Letter, ScheduleEntry } from "../data/types.js";
import { resolveCourse } from "../domain/courses.js";
import { summarizeAttendance } from "../domain/attendance.js";
import { summarizeGrades } from "../domain/grades.js";
import { whatIfGrade } from "../domain/whatif.js";
import { gpa, letterFor, isPassing, PASS_LETTER } from "../domain/gpa.js";
import { freeGaps, type Busy } from "../domain/freetime.js";
import { DAY_START_HOUR, DAY_END_HOUR } from "../config.js";
import { atLocalTime, parseInstant, toIsoLocal, toLocalDate, toLocalText, weekday } from "./time.js";
import { DAY, fail, ok, num, withStudent, readOnly, readWindow } from "./helpers.js";

const hhmm = (d: Date) => toLocalText(d).slice(11);
const dayLabel = (d: Date) => `${weekday(d)} ${toLocalDate(d)}`;
const DEFAULT_EXAM_MINUTES = 120;

const courseArg = z.string().optional().describe("Course code or part of the name, e.g. FIZ101");
const dateArg = z.string().optional().describe("ISO date (YYYY-MM-DD); default today in campus time");

/** Registers the schedule, campus, planning and course tools. */
export function registerCampusTools(server: McpServer, ds: CampusDataSource, now: () => Date): void {
  const pickCourses = (studentId: number, query?: string): Course[] | { error: string } =>
    resolveCourse(ds.listCourses(studentId), query);

  /** Exactly one course, for tools where the course is required. */
  const pickOne = (studentId: number, query: string): Course | { error: string } => {
    const r = pickCourses(studentId, query);
    if ("error" in r) return r;
    if (r.length !== 1) return { error: `'${query}' matches ${r.map((c) => c.code).join(", ")}. Use a course code.` };
    return r[0];
  };

  /** Course ids for an optional filter: undefined means all courses. */
  const courseIds = (studentId: number, query?: string): (number | undefined)[] | { error: string } => {
    if (query === undefined) return [undefined];
    const r = pickCourses(studentId, query);
    return "error" in r ? r : r.map((c) => c.id);
  };

  /** Start of a campus day: date arg (YYYY-MM-DD) or today. */
  const dayStart = (date?: string): Date | undefined =>
    date === undefined ? parseInstant(toLocalDate(now()), "start") : parseInstant(date, "start");

  const scheduleFor = (studentId: number, from: Date, to: Date, ids: (number | undefined)[]): ScheduleEntry[] =>
    ids
      .flatMap((id) => ds.listSchedule(studentId, from.toISOString(), to.toISOString(), id))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.courseCode.localeCompare(b.courseCode));

  const examsFor = (studentId: number, from: Date, to: Date, ids: (number | undefined)[]): ExamEntry[] =>
    ids
      .flatMap((id) => ds.listExams(studentId, from.toISOString(), to.toISOString(), id))
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id - b.id);

  const classLine = (s: ScheduleEntry) =>
    [`${dayLabel(new Date(s.startsAt))} ${hhmm(new Date(s.startsAt))}-${hhmm(new Date(s.endsAt))}`,
      `${s.courseCode} ${s.courseName}`, s.room, s.instructorName].filter(Boolean).join(" · ");

  const examLine = (e: ExamEntry) =>
    [`${dayLabel(new Date(e.dueAt))} ${hhmm(new Date(e.dueAt))}`, `${e.courseCode} ${e.title} (${e.kind})`,
      e.durationMinutes ? `${e.durationMinutes} min` : null, e.location, e.seat ? `seat ${e.seat}` : null, e.notes]
      .filter(Boolean).join(" · ");

  const scheduleOut = (s: ScheduleEntry) => ({
    ...s, startsAt: toIsoLocal(new Date(s.startsAt)), endsAt: toIsoLocal(new Date(s.endsAt)),
  });
  const examOut = (e: ExamEntry) => ({ ...e, dueAt: toIsoLocal(new Date(e.dueAt)) });

  const scheduleSchema = z.object({
    courseCode: z.string(), courseName: z.string(), startsAt: z.string(), endsAt: z.string(),
    room: z.string().nullable(), instructorName: z.string().nullable(),
  });
  const examSchema = z.object({
    id: z.number(), courseCode: z.string(), courseName: z.string(), title: z.string(), kind: z.string(),
    dueAt: z.string(), location: z.string().nullable(), notes: z.string().nullable(),
    durationMinutes: z.number().nullable(), seat: z.string().nullable(),
  });

  // ---------- Schedule ----------

  server.registerTool(
    "get_my_schedule",
    {
      title: "My class schedule",
      description:
        "The signed-in student's class meetings with times, rooms and instructors. Defaults to the 7 days starting today. Also says which class is next.",
      inputSchema: {
        from: z.string().optional().describe("ISO date or datetime; default start of today"),
        to: z.string().optional().describe("ISO date or datetime; default from + 7 days"),
        course: courseArg,
      },
      outputSchema: { from: z.string(), to: z.string(), next: scheduleSchema.nullable(), classes: z.array(scheduleSchema) },
      annotations: readOnly,
    },
    withStudent((studentId, args: { from?: string; to?: string; course?: string }) => {
      const w = readWindow(args, dayStart()!, 7);
      if ("error" in w) return fail(w.error);
      const ids = courseIds(studentId, args.course);
      if ("error" in ids) return fail(ids.error);
      const classes = scheduleFor(studentId, w.from, w.to, ids);
      const at = now().getTime();
      const next = scheduleFor(studentId, now(), new Date(at + 30 * DAY), ids)[0] ?? null;
      const lines = classes.map(classLine);
      const nextLine = next ? `Next class: ${classLine(next)}` : "No upcoming classes in the next 30 days.";
      const text = [nextLine, "", ...(lines.length ? lines : [`No classes between ${toLocalText(w.from)} and ${toLocalText(w.to)}.`])].join("\n");
      return ok(text, {
        from: toIsoLocal(w.from), to: toIsoLocal(w.to),
        next: next && scheduleOut(next), classes: classes.map(scheduleOut),
      });
    }),
  );

  server.registerTool(
    "get_exam_schedule",
    {
      title: "My exam schedule",
      description:
        "Upcoming exams and quizzes for the signed-in student with date, time, duration, room and the student's own seat. Defaults to the next 60 days.",
      inputSchema: {
        from: z.string().optional().describe("ISO date or datetime; default now"),
        to: z.string().optional().describe("ISO date or datetime; default from + 60 days"),
        course: courseArg,
      },
      outputSchema: { from: z.string(), to: z.string(), exams: z.array(examSchema) },
      annotations: readOnly,
    },
    withStudent((studentId, args: { from?: string; to?: string; course?: string }) => {
      const w = readWindow(args, now(), 60);
      if ("error" in w) return fail(w.error);
      const ids = courseIds(studentId, args.course);
      if ("error" in ids) return fail(ids.error);
      const exams = examsFor(studentId, w.from, w.to, ids);
      const text = exams.length
        ? exams.map(examLine).join("\n")
        : `No exams between ${toLocalText(w.from)} and ${toLocalText(w.to)}.`;
      return ok(text, { from: toIsoLocal(w.from), to: toIsoLocal(w.to), exams: exams.map(examOut) });
    }),
  );

  server.registerTool(
    "find_free_time",
    {
      title: "Find free time",
      description: `Free gaps (30+ minutes) in the signed-in student's day between ${DAY_START_HOUR}:00 and ${DAY_END_HOUR}:00 campus time, around classes and exams. Today's gaps start from now.`,
      inputSchema: {
        date: dateArg,
        min_minutes: z.number().int().min(15).max(600).default(30).describe("Shortest gap to report"),
      },
      outputSchema: {
        date: z.string(),
        busy: z.array(z.object({ label: z.string(), start: z.string(), end: z.string() })),
        free: z.array(z.object({ start: z.string(), end: z.string(), minutes: z.number() })),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { date?: string; min_minutes?: number }) => {
      const start0 = dayStart(args.date);
      if (!start0) return fail(`Could not read 'date': '${args.date}'. Use YYYY-MM-DD.`);
      const date = toLocalDate(start0);
      const open = atLocalTime(start0, DAY_START_HOUR, 0);
      const close = atLocalTime(start0, DAY_END_HOUR, 0);
      const endOfDay = parseInstant(date, "end")!;
      const busy: Busy[] = [
        ...ds.listSchedule(studentId, start0.toISOString(), endOfDay.toISOString()).map((s) => ({
          start: new Date(s.startsAt), end: new Date(s.endsAt), label: `${s.courseCode} class${s.room ? ` (${s.room})` : ""}`,
        })),
        ...ds.listExams(studentId, start0.toISOString(), endOfDay.toISOString()).map((e) => ({
          start: new Date(e.dueAt),
          end: new Date(new Date(e.dueAt).getTime() + (e.durationMinutes ?? DEFAULT_EXAM_MINUTES) * 60000),
          label: `${e.courseCode} ${e.title}`,
        })),
      ].sort((a, b) => a.start.getTime() - b.start.getTime());
      const from = new Date(Math.max(open.getTime(), now().getTime()));
      const gaps = from < close ? freeGaps(from, close, busy, args.min_minutes ?? 30) : [];
      const busyLines = busy.map((b) => `  ${hhmm(b.start)}-${hhmm(b.end)} ${b.label}`);
      const freeLines = gaps.map((g) => `  ${hhmm(g.start)}-${hhmm(g.end)} (${g.minutes} min)`);
      const text = [
        `${weekday(start0)} ${date}`,
        busy.length ? "Busy:" : "No classes or exams.", ...busyLines,
        gaps.length ? "Free:" : "No free gaps left in the campus day.", ...freeLines,
      ].join("\n");
      return ok(text, {
        date,
        busy: busy.map((b) => ({ label: b.label, start: toIsoLocal(b.start), end: toIsoLocal(b.end) })),
        free: gaps.map((g) => ({ start: toIsoLocal(g.start), end: toIsoLocal(g.end), minutes: g.minutes })),
      });
    }),
  );

  // ---------- Campus ----------

  server.registerTool(
    "get_cafeteria_menu",
    {
      title: "Cafeteria menu",
      description: "The campus cafeteria menu (breakfast, lunch, dinner) for a day, with calories and the vegetarian option.",
      inputSchema: { date: dateArg, meal: z.enum(["breakfast", "lunch", "dinner"]).optional() },
      outputSchema: {
        date: z.string(),
        meals: z.array(z.object({
          date: z.string(), meal: z.string(), items: z.array(z.string()),
          calories: z.number().nullable(), vegetarianOption: z.string().nullable(),
        })),
      },
      annotations: readOnly,
    },
    withStudent((_studentId, args: { date?: string; meal?: string }) => {
      const start = dayStart(args.date);
      if (!start) return fail(`Could not read 'date': '${args.date}'. Use YYYY-MM-DD.`);
      const date = toLocalDate(start);
      const meals = ds.getMenu(date).filter((m) => !args.meal || m.meal === args.meal);
      const text = meals.length
        ? [`Menu for ${weekday(start)} ${date}:`, ...meals.map((m) =>
            `  ${m.meal}: ${m.items.join(", ")}${m.calories ? ` (${m.calories} kcal)` : ""}${m.vegetarianOption ? `; vegetarian: ${m.vegetarianOption}` : ""}`)].join("\n")
        : `No menu published for ${date}.`;
      return ok(text, { date, meals });
    }),
  );

  server.registerTool(
    "get_campus_announcements",
    {
      title: "Campus announcements",
      description:
        "Recent campus-wide announcements and announcements from the signed-in student's courses (room changes, cancellations, exam topics), newest first.",
      inputSchema: {
        course: courseArg,
        days: z.number().int().min(1).max(90).default(14).describe("How many days back to look"),
      },
      outputSchema: {
        announcements: z.array(z.object({
          id: z.number(), courseCode: z.string().nullable(), title: z.string(), body: z.string(),
          author: z.string(), publishedAt: z.string(),
        })),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course?: string; days?: number }) => {
      const ids = courseIds(studentId, args.course);
      if ("error" in ids) return fail(ids.error);
      const until = now();
      const since = new Date(until.getTime() - (args.days ?? 14) * DAY);
      const rows = ids
        .flatMap((id) => ds.listAnnouncements(studentId, since.toISOString(), until.toISOString(), id))
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.id - a.id);
      const text = rows.length
        ? rows.map((a) => `${toLocalText(new Date(a.publishedAt))} · ${a.courseCode ?? "Campus"} · ${a.title}: ${a.body} (${a.author})`).join("\n")
        : `No announcements in the last ${args.days ?? 14} days.`;
      return ok(text, { announcements: rows.map((a) => ({ ...a, publishedAt: toIsoLocal(new Date(a.publishedAt)) })) });
    }),
  );

  server.registerTool(
    "get_academic_calendar",
    {
      title: "Academic calendar",
      description:
        "Campus academic calendar: term dates, registration and add/drop or withdrawal deadlines, holidays and exam weeks. Defaults to today through the next 120 days.",
      inputSchema: {
        from: z.string().optional().describe("ISO date; default today"),
        to: z.string().optional().describe("ISO date; default from + 120 days"),
        kind: z.enum(["term", "registration", "holiday", "exam_week", "event"]).optional(),
      },
      outputSchema: {
        from: z.string(), to: z.string(),
        events: z.array(z.object({
          id: z.number(), title: z.string(), kind: z.string(), startsOn: z.string(), endsOn: z.string(),
          notes: z.string().nullable(),
        })),
      },
      annotations: readOnly,
    },
    withStudent((_studentId, args: { from?: string; to?: string; kind?: string }) => {
      const w = readWindow(args, dayStart()!, 120);
      if ("error" in w) return fail(w.error);
      const from = toLocalDate(w.from), to = toLocalDate(w.to);
      const events = ds.listCalendarEvents(from, to, args.kind);
      const text = events.length
        ? events.map((e) => `${e.startsOn === e.endsOn ? e.startsOn : `${e.startsOn} to ${e.endsOn}`} · ${e.title} (${e.kind})${e.notes ? ` · ${e.notes}` : ""}`).join("\n")
        : `No calendar events between ${from} and ${to}.`;
      return ok(text, { from, to, events });
    }),
  );

  // ---------- Grades and planning ----------

  server.registerTool(
    "what_if_grade",
    {
      title: "What-if grade calculator",
      description:
        "Projects the signed-in student's course average and letter grade if they score the given (hypothetical) marks on named grade items, e.g. 'If I get 70 on the final'. Real scores are used where they exist; items still ungraded and not given are assumed to score the current average, the same assumption get_my_grades uses.",
      inputSchema: {
        course: z.string().describe("Course code or part of the name"),
        scores: z.array(z.object({
          item: z.string().describe("Grade item title, e.g. Final or Homework"),
          score: z.number().describe("Hypothetical score (out of the item's max, usually 100)"),
        })).min(1),
      },
      outputSchema: {
        courseCode: z.string(), courseName: z.string(),
        items: z.array(z.object({
          title: z.string(), weight: z.number(), score: z.number().nullable(), maxScore: z.number(),
          hypothetical: z.boolean(), assumed: z.boolean(),
        })),
        coveredWeight: z.number(), totalWeight: z.number(), missing: z.array(z.string()),
        assumedPercent: z.number().nullable(),
        projectedAverage: z.number().nullable(), letter: z.string().nullable(),
        passMark: z.number(), passes: z.boolean().nullable(),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course: string; scores: { item: string; score: number }[] }) => {
      const c = pickOne(studentId, args.course);
      if ("error" in c) return fail(c.error);
      let r;
      try {
        r = whatIfGrade(c, ds.listGradeItems(studentId, c.id), args.scores);
      } catch (e) {
        return fail((e as Error).message);
      }
      const head = r.projectedAverage === null
        ? `${r.courseCode}: no scores to project.`
        : `${r.courseCode} ${r.courseName}: you would finish with ${num(r.projectedAverage)} (${r.letter}), ${r.passes ? "passing" : "not passing"} (pass mark ${num(r.passMark)}).` +
          (r.missing.length ? ` Assumes ${r.missing.join(", ")} at your current average of ${num(r.assumedPercent ?? 0)}.` : "");
      const lines = r.items.map((i) =>
        `  ${i.title} (${num(i.weight)}%): ${i.score === null ? "not scored" : `${num(i.score)}/${num(i.maxScore)}`}${i.hypothetical ? " (what-if)" : i.assumed ? " (assumed)" : ""}`);
      return ok([head, ...lines].join("\n"), { ...r });
    }),
  );

  server.registerTool(
    "get_gpa",
    {
      title: "My GPA",
      description:
        "The signed-in student's cumulative GPA (4.0 scale) from earlier terms, plus a projection for this term from current course averages. Set pass_all to see the GPA if every current course ends at least at the lowest passing grade.",
      inputSchema: {
        pass_all: z.boolean().default(false).describe("Project failing current courses as the lowest passing letter (DD)"),
      },
      outputSchema: {
        cumulativeGpa: z.number().nullable(), completedCredits: z.number(),
        transcript: z.array(z.object({ code: z.string(), name: z.string(), credits: z.number(), term: z.string(), letter: z.string() })),
        currentTerm: z.array(z.object({
          code: z.string(), name: z.string(), credits: z.number(),
          currentAverage: z.number().nullable(), projectedLetter: z.string().nullable(),
        })),
        projectedTermGpa: z.number().nullable(), projectedCumulativeGpa: z.number().nullable(),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { pass_all?: boolean }) => {
      const transcript = ds.listCompletedCourses(studentId);
      const cumulativeGpa = gpa(transcript);
      const completedCredits = transcript.reduce((s, t) => s + t.credits, 0);
      const currentTerm = ds.listCourses(studentId).map((c) => {
        const details = ds.getCourseDetails(studentId, c.id);
        const avg = summarizeGrades(c, ds.listGradeItems(studentId, c.id)).currentAverage;
        let letter: Letter | null = avg === null ? null : letterFor(avg);
        if (letter && args.pass_all && !isPassing(letter)) letter = PASS_LETTER;
        return { code: c.code, name: c.name, credits: details?.credits ?? 0, currentAverage: avg, projectedLetter: letter };
      });
      const projected = currentTerm.filter((c) => c.projectedLetter !== null)
        .map((c) => ({ credits: c.credits, letter: c.projectedLetter as Letter }));
      const projectedTermGpa = gpa(projected);
      const projectedCumulativeGpa = gpa([...transcript, ...projected]);
      const fmt = (g: number | null) => (g === null ? "n/a" : g.toFixed(2));
      const text = [
        `Cumulative GPA: ${fmt(cumulativeGpa)} over ${completedCredits} credits.`,
        `This term (projected from current averages${args.pass_all ? ", failing courses counted as DD" : ""}): term GPA ${fmt(projectedTermGpa)}, cumulative ${fmt(projectedCumulativeGpa)}.`,
        ...currentTerm.map((c) => `  ${c.code} ${c.name} (${c.credits} cr): ${c.currentAverage === null ? "no grades yet" : `${num(c.currentAverage)} → ${c.projectedLetter}`}`),
        "Earlier terms:",
        ...transcript.map((t) => `  ${t.term} · ${t.code} ${t.name} (${t.credits} cr): ${t.letter}`),
      ].join("\n");
      return ok(text, { cumulativeGpa, completedCredits, transcript, currentTerm, projectedTermGpa, projectedCumulativeGpa });
    }),
  );

  // ---------- Courses ----------

  server.registerTool(
    "get_course_info",
    {
      title: "Course info",
      description:
        "Course details for the signed-in student's courses: instructor, email, office and office hours, credits/ECTS, grading breakdown, pass mark and absence limit.",
      inputSchema: { course: courseArg },
      outputSchema: {
        courses: z.array(z.object({
          code: z.string(), name: z.string(), term: z.string(), credits: z.number(), ects: z.number(),
          description: z.string().nullable(), absenceLimit: z.number(), passMark: z.number(),
          instructor: z.object({
            name: z.string(), title: z.string(), email: z.string(),
            office: z.string().nullable(), officeHours: z.string().nullable(),
          }).nullable(),
          grading: z.array(z.object({ title: z.string(), kind: z.string(), weight: z.number() })),
        })),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course?: string }) => {
      const courses = pickCourses(studentId, args.course);
      if ("error" in courses) return fail(courses.error);
      const out = courses.flatMap((c) => {
        const d = ds.getCourseDetails(studentId, c.id);
        if (!d) return [];
        const grading = ds.listGradeItems(studentId, c.id).map((i) => ({ title: i.title, kind: i.kind, weight: i.weight }));
        return [{
          code: d.code, name: d.name, term: d.term, credits: d.credits, ects: d.ects, description: d.description,
          absenceLimit: d.absenceLimit, passMark: d.passMark, instructor: d.instructor, grading,
        }];
      });
      const text = out.map((c) => [
        `${c.code} ${c.name} (${c.credits} credits, ${c.ects} ECTS, ${c.term})`,
        c.description ? `  ${c.description}` : null,
        c.instructor
          ? `  Instructor: ${c.instructor.title} ${c.instructor.name} · ${c.instructor.email}${c.instructor.office ? ` · office ${c.instructor.office}` : ""}${c.instructor.officeHours ? ` · office hours ${c.instructor.officeHours}` : ""}`
          : "  Instructor: not assigned",
        `  Grading: ${c.grading.map((g) => `${g.title} ${num(g.weight)}%`).join(", ")}; pass mark ${num(c.passMark)}; absence limit ${c.absenceLimit} sessions`,
      ].filter(Boolean).join("\n")).join("\n");
      return ok(text || "No courses.", { courses: out });
    }),
  );

  server.registerTool(
    "get_course_materials",
    {
      title: "Course materials",
      description: "Slides, notes, readings and recordings posted for the signed-in student's courses, newest first, with links.",
      inputSchema: {
        course: courseArg,
        kind: z.enum(["slides", "notes", "reading", "video", "assignment"]).optional(),
        week: z.number().int().min(1).max(20).optional().describe("Course week number"),
        limit: z.number().int().min(1).max(50).default(10),
      },
      outputSchema: {
        materials: z.array(z.object({
          id: z.number(), courseCode: z.string(), title: z.string(), kind: z.string(), url: z.string(),
          week: z.number().nullable(), publishedAt: z.string(),
        })),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course?: string; kind?: string; week?: number; limit?: number }) => {
      const courses = pickCourses(studentId, args.course);
      if ("error" in courses) return fail(courses.error);
      const rows = courses
        .flatMap((c) => ds.listMaterials(studentId, c.id, args.kind))
        .filter((m) => args.week === undefined || m.week === args.week)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.id - a.id)
        .slice(0, args.limit ?? 10);
      const text = rows.length
        ? rows.map((m) => `${toLocalDate(new Date(m.publishedAt))} · ${m.courseCode} · ${m.title} (${m.kind}) · ${m.url}`).join("\n")
        : "No materials found.";
      return ok(text, { materials: rows.map((m) => ({ ...m, publishedAt: toIsoLocal(new Date(m.publishedAt)) })) });
    }),
  );

  server.registerTool(
    "contact_instructor",
    {
      title: "Contact instructor",
      description:
        "The instructor's contact details and office hours for one of the signed-in student's courses, plus a polite draft email the student can copy. Nothing is sent.",
      inputSchema: {
        course: z.string().describe("Course code or part of the name"),
        topic: z.string().max(200).optional().describe("What the email is about, e.g. 'missing the lab on Thursday'"),
        language: z.enum(["en", "tr"]).default("en"),
      },
      outputSchema: {
        courseCode: z.string(),
        instructor: z.object({
          name: z.string(), title: z.string(), email: z.string(),
          office: z.string().nullable(), officeHours: z.string().nullable(),
        }),
        draft: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
      },
      annotations: readOnly,
    },
    withStudent((studentId, args: { course: string; topic?: string; language?: "en" | "tr" }) => {
      const c = pickOne(studentId, args.course);
      if ("error" in c) return fail(c.error);
      const d = ds.getCourseDetails(studentId, c.id);
      const me = ds.getStudent(studentId);
      if (!d?.instructor || !me) return fail(`No instructor is listed for ${c.code}.`);
      const i = d.instructor;
      const topic = args.topic?.trim();
      const draft = args.language === "tr"
        ? {
            subject: `${c.code} - ${topic ?? "Ders hakkında"}`,
            body: [`Sayın ${i.title} ${i.name},`, "",
              `${c.code} ${c.name} dersinizi alan öğrencinizim. ${topic ? `${topic} konusunda sizinle iletişime geçmek istedim.` : "Ders hakkında bir sorum olacaktı."}`,
              "", i.officeHours ? `Uygunsanız ofis saatinizde (${i.officeHours}) uğrayabilirim.` : "Uygun olduğunuz bir zamanda görüşebilir miyiz?",
              "", "Saygılarımla,", me.name, `Öğrenci No: ${me.studentNo}`].join("\n"),
          }
        : {
            subject: `${c.code}: ${topic ?? "Question about the course"}`,
            body: [`Dear ${i.title} ${i.name},`, "",
              `I am a student in your ${c.code} ${c.name} course. ${topic ? `I am writing about ${topic}.` : "I have a question about the course."}`,
              "", i.officeHours ? `If it suits you, I could come by during your office hours (${i.officeHours}).` : "Could we find a time to talk?",
              "", "Kind regards,", me.name, `Student no: ${me.studentNo}`].join("\n"),
          };
      const text = [
        `${i.title} ${i.name} · ${i.email}${i.office ? ` · office ${i.office}` : ""}${i.officeHours ? ` · office hours ${i.officeHours}` : ""}`,
        "", "Draft email (not sent):", `To: ${i.email}`, `Subject: ${draft.subject}`, "", draft.body,
      ].join("\n");
      return ok(text, { courseCode: c.code, instructor: i, draft: { to: i.email, ...draft } });
    }),
  );

  // ---------- Weekly briefing ----------

  server.registerTool(
    "weekly_briefing",
    {
      title: "Weekly briefing",
      description:
        "One summary of what the signed-in student should care about in the next 7 days: exams (with seats), deadlines, courses at risk on attendance or grades, classes, calendar dates and recent announcements.",
      inputSchema: {},
      outputSchema: {
        from: z.string(), to: z.string(),
        exams: z.array(examSchema),
        deadlines: z.array(z.object({ courseCode: z.string(), title: z.string(), kind: z.string(), dueAt: z.string() })),
        attendanceRisks: z.array(z.object({ courseCode: z.string(), remainingAllowed: z.number() })),
        gradeRisks: z.array(z.object({ courseCode: z.string(), currentAverage: z.number().nullable(), requiredOnFinal: z.number().nullable(), finalStatus: z.string() })),
        classCount: z.number(),
        calendar: z.array(z.object({ title: z.string(), kind: z.string(), startsOn: z.string(), endsOn: z.string() })),
        announcements: z.array(z.object({ courseCode: z.string().nullable(), title: z.string(), publishedAt: z.string() })),
      },
      annotations: readOnly,
    },
    withStudent((studentId) => {
      const from = now();
      const to = new Date(from.getTime() + 7 * DAY);
      const courses = ds.listCourses(studentId);
      const exams = ds.listExams(studentId, from.toISOString(), to.toISOString());
      const deadlines = ds.listDeadlines(studentId, from.toISOString(), to.toISOString())
        .filter((d) => d.kind === "assignment" || d.kind === "project");
      const attendanceRisks = courses
        .map((c) => summarizeAttendance(c, ds.listSessions(studentId, c.id), from))
        .filter((a) => a.atRisk)
        .map((a) => ({ courseCode: a.courseCode, remainingAllowed: a.remainingAllowed }));
      const gradeRisks = courses
        .map((c) => summarizeGrades(c, ds.listGradeItems(studentId, c.id)))
        .filter((g) => g.finalStatus === "out_of_reach" || (g.finalStatus === "needed" && (g.requiredOnFinal ?? 0) >= 50))
        .map((g) => ({ courseCode: g.courseCode, currentAverage: g.currentAverage, requiredOnFinal: g.requiredOnFinal, finalStatus: g.finalStatus }));
      const classes = ds.listSchedule(studentId, from.toISOString(), to.toISOString());
      const calendar = ds.listCalendarEvents(toLocalDate(from), toLocalDate(to))
        .filter((e) => e.kind !== "term")
        .map((e) => ({ title: e.title, kind: e.kind, startsOn: e.startsOn, endsOn: e.endsOn }));
      const announcements = ds.listAnnouncements(studentId, new Date(from.getTime() - 7 * DAY).toISOString(), from.toISOString())
        .map((a) => ({ courseCode: a.courseCode, title: a.title, publishedAt: toIsoLocal(new Date(a.publishedAt)) }));

      const section = (title: string, lines: string[], empty: string) => [title, ...(lines.length ? lines.map((l) => `  ${l}`) : [`  ${empty}`])];
      const text = [
        `Your week (${toLocalDate(from)} to ${toLocalDate(to)}):`,
        ...section("Exams:", exams.map(examLine), "No exams this week."),
        ...section("Deadlines:", deadlines.map((d) => `${dayLabel(new Date(d.dueAt))} ${hhmm(new Date(d.dueAt))} · ${d.courseCode} · ${d.title} (${d.kind})`), "Nothing due."),
        ...section("Watch out:", [
          ...attendanceRisks.map((a) => `${a.courseCode}: only ${num(a.remainingAllowed)} absences left. Don't miss class.`),
          ...gradeRisks.map((g) => g.finalStatus === "out_of_reach"
            ? `${g.courseCode}: passing is out of reach on the final alone (average ${num(g.currentAverage ?? 0)}).`
            : `${g.courseCode}: you need ${num(g.requiredOnFinal ?? 0)} on the final to pass (average ${num(g.currentAverage ?? 0)}).`),
        ], "No courses at risk."),
        `Classes: ${classes.length} this week${classes[0] ? `; next is ${classLine(classes[0])}` : ""}.`,
        ...section("Calendar:", calendar.map((e) => `${e.startsOn === e.endsOn ? e.startsOn : `${e.startsOn} to ${e.endsOn}`} · ${e.title}`), "Nothing on the academic calendar."),
        ...section("New announcements:", announcements.map((a) => `${a.courseCode ?? "Campus"}: ${a.title}`), "None."),
      ].join("\n");
      return ok(text, {
        from: toIsoLocal(from), to: toIsoLocal(to),
        exams: exams.map(examOut),
        deadlines: deadlines.map((d) => ({ courseCode: d.courseCode, title: d.title, kind: d.kind, dueAt: toIsoLocal(new Date(d.dueAt)) })),
        attendanceRisks, gradeRisks, classCount: classes.length, calendar, announcements,
      });
    }),
  );
}
