import type { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { openDb } from "./db.js";
import { hashPassword } from "../auth/password.js";
import { config } from "../config.js";
import { atLocalTime } from "../mcp/time.js";

const DAY = 24 * 60 * 60 * 1000;
const TERM = "2026-2027 Fall";
const PASSWORD = "paumcp2026";
type Status = "attended" | "partial" | "missed";

const STUDENTS = [
  { no: "20230001", name: "Ayşe Yılmaz", email: "ayse.yilmaz@paumcp.example" },
  { no: "20230002", name: "Mehmet Kaya", email: "mehmet.kaya@paumcp.example" },
  { no: "20230003", name: "Elif Demir", email: "elif.demir@paumcp.example" },
];
const COURSES = [
  { code: "MAT101", name: "Calculus I", limit: 4 },
  { code: "FIZ101", name: "Physics I", limit: 4 },
  { code: "BIL102", name: "Intro to Programming", limit: 3 },
  { code: "ENG101", name: "Academic English", limit: 5 },
];

// Attendance for the 5 past sessions (oldest first), keyed "studentNo:courseCode".
// Anything not listed is fully attended.
const A: Status = "attended", P: Status = "partial", M: Status = "missed";
const ATTENDANCE: Record<string, Status[]> = {
  "20230001:FIZ101": [M, A, M, P, M],
  "20230001:MAT101": [A, A, M, A, A],
  "20230002:MAT101": [A, A, A, P, A],
  "20230003:BIL102": [A, M, A, A, M],
};

// [title, kind, weight, isFinal]; Midterm 1 + Quiz 1 graded.
const GRADE_ITEMS: [string, string, number, boolean][] = [
  ["Midterm 1", "exam", 30, false],
  ["Quiz 1", "quiz", 10, false],
  ["Homework", "assignment", 20, false],
  ["Final", "exam", 40, true],
];
const SCORES: Record<string, [number, number]> = {
  "20230001:MAT101": [45, 60],
  "20230001:FIZ101": [58, 70],
  "20230001:BIL102": [72, 80],
  "20230001:ENG101": [66, 75],
  "20230002:MAT101": [82, 90],
  "20230002:FIZ101": [75, 85],
  "20230002:BIL102": [88, 95],
  "20230002:ENG101": [79, 84],
  "20230003:MAT101": [64, 70],
  "20230003:FIZ101": [55, 62],
  "20230003:BIL102": [70, 65],
  "20230003:ENG101": [91, 88],
};

export function seed(db: DatabaseSync, now: Date): void {
  // Day offsets from `now`, snapped to a realistic campus wall-clock time (Europe/Istanbul by default).
  const atTime = (days: number, h: number, m: number) =>
    atLocalTime(new Date(now.getTime() + days * DAY), h, m, config.campusTz).toISOString();
  const at = (days: number) => new Date(now.getTime() + days * DAY).toISOString(); // graded_at only
  const classAt = (days: number) => atTime(days, 10, 0);
  const dueAt = (days: number) => atTime(days, 23, 59); // assignments and projects
  const examAt = (days: number) => atTime(days, 10, 0); // exams and quizzes
  db.exec("BEGIN");
  try {
    const insStudent = db.prepare(
      "INSERT INTO students (name, student_no, email, password_hash) VALUES (?,?,?,?)");
    const studentId: Record<string, number> = {};
    for (const s of STUDENTS) {
      studentId[s.no] = Number(insStudent.run(s.name, s.no, s.email, hashPassword(PASSWORD)).lastInsertRowid);
    }

    const insCourse = db.prepare(
      "INSERT INTO courses (code, name, term, absence_limit) VALUES (?,?,?,?)");
    const courseId: Record<string, number> = {};
    for (const c of COURSES) {
      courseId[c.code] = Number(insCourse.run(c.code, c.name, TERM, c.limit).lastInsertRowid);
    }

    const insEnroll = db.prepare("INSERT INTO enrollments (student_id, course_id) VALUES (?,?)");
    const insSession = db.prepare("INSERT INTO class_sessions (course_id, starts_at) VALUES (?,?)");
    const insAtt = db.prepare("INSERT INTO attendance (session_id, student_id, status) VALUES (?,?,?)");
    const insItem = db.prepare(
      "INSERT INTO grade_items (course_id, title, kind, weight, max_score, is_final, graded_at) VALUES (?,?,?,?,100,?,?)");
    const insGrade = db.prepare("INSERT INTO grades (grade_item_id, student_id, score) VALUES (?,?,?)");

    for (const c of COURSES) {
      const cid = courseId[c.code];
      for (const s of STUDENTS) insEnroll.run(studentId[s.no], cid);

      // 10 weekly sessions: 5 in the past (-31.5d..-3.5d), 5 in the future (+3.5d..+31.5d).
      const sessionIds: { id: number; past: boolean }[] = [];
      for (let i = 0; i < 10; i++) {
        const offset = (i - 4.5) * 7;
        const id = Number(insSession.run(cid, classAt(offset)).lastInsertRowid);
        sessionIds.push({ id, past: offset < 0 });
      }
      for (const s of STUDENTS) {
        const pattern = ATTENDANCE[`${s.no}:${c.code}`];
        sessionIds.filter((x) => x.past).forEach((x, i) =>
          insAtt.run(x.id, studentId[s.no], pattern?.[i] ?? "attended"));
      }

      GRADE_ITEMS.forEach(([title, kind, weight, isFinal], idx) => {
        const gradedAt = idx < 2 ? at(-14) : null;
        const itemId = Number(insItem.run(cid, title, kind, weight, isFinal ? 1 : 0, gradedAt).lastInsertRowid);
        if (idx < 2) {
          for (const s of STUDENTS) insGrade.run(itemId, studentId[s.no], SCORES[`${s.no}:${c.code}`][idx]);
        }
      });
    }

    const insDl = db.prepare(
      "INSERT INTO deadlines (course_id, title, kind, due_at, location, notes) VALUES (?,?,?,?,?,?)");
    const hall = "Mühendislik Fakültesi A-201";
    insDl.run(courseId.MAT101, "Problem Set 5", "assignment", dueAt(2), null, "Submit via the course portal");
    insDl.run(courseId.BIL102, "Course Project", "project", dueAt(9), null, "Demo in lab session");
    insDl.run(courseId.FIZ101, "Midterm 2", "exam", examAt(10), hall, "Bring student ID");
    insDl.run(courseId.MAT101, "Midterm 2", "exam", examAt(12), hall, "Calculators not allowed");
    insDl.run(courseId.ENG101, "Essay 1", "assignment", dueAt(-3), null, null);
    insDl.run(courseId.ENG101, "Final Exam", "exam", examAt(30), hall, null);

    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = config.dbPath;
  mkdirSync(dirname(path), { recursive: true });
  for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
  const db = openDb(path);
  seed(db, new Date());
  db.close();
  console.log(`Seeded ${path}`);
}
