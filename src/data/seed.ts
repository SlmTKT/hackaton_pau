import type { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { openDb } from "./db.js";
import { hashPassword } from "../auth/password.js";
import { config } from "../config.js";
import { atLocalTime, toLocalText } from "../mcp/time.js";

const DAY = 24 * 60 * 60 * 1000;
const TERM = "2026-2027 Fall";
const PASSWORD = "paumcp2026";
type Status = "attended" | "partial" | "missed";

const STUDENTS = [
  { no: "20230001", name: "Ayşe Yılmaz", email: "ayse.yilmaz@paumcp.example" },
  { no: "20230002", name: "Mehmet Kaya", email: "mehmet.kaya@paumcp.example" },
  { no: "20230003", name: "Elif Demir", email: "elif.demir@paumcp.example" },
];
const INSTRUCTORS = [
  { key: "MAT", name: "Ahmet Öztürk", title: "Prof. Dr.", email: "ahmet.ozturk@paumcp.example", office: "Fen Fakültesi B-312", hours: "Tue 14:00-16:00" },
  { key: "FIZ", name: "Zeynep Arslan", title: "Doç. Dr.", email: "zeynep.arslan@paumcp.example", office: "Fen Fakültesi C-105", hours: "Wed 10:00-12:00" },
  { key: "BIL", name: "Can Şahin", title: "Dr. Öğr. Üyesi", email: "can.sahin@paumcp.example", office: "Mühendislik Fakültesi A-410", hours: "Thu 13:00-15:00" },
  { key: "ENG", name: "Sarah Mitchell", title: "Öğr. Gör.", email: "sarah.mitchell@paumcp.example", office: "Yabancı Diller Y-021", hours: "Mon 15:00-16:30" },
];
// shift: days added to the weekly slot so courses meet on different days; hour/len: local start and length.
const COURSES = [
  { code: "MAT101", name: "Calculus I", limit: 4, credits: 4, ects: 6, instructor: "MAT", shift: 0, hour: 10, len: 2, room: "Fen Fakültesi Amfi 1",
    description: "Limits, derivatives and integrals of single-variable functions." },
  { code: "FIZ101", name: "Physics I", limit: 4, credits: 4, ects: 6, instructor: "FIZ", shift: 1, hour: 13, len: 2, room: "Fen Fakültesi Amfi 2",
    description: "Mechanics: motion, forces, energy and momentum, with weekly lab work." },
  { code: "BIL102", name: "Intro to Programming", limit: 3, credits: 3, ects: 5, instructor: "BIL", shift: 2, hour: 9, len: 3, room: "Mühendislik Fakültesi Lab-3",
    description: "Programming fundamentals in Python: data types, control flow, functions and files." },
  { code: "ENG101", name: "Academic English", limit: 5, credits: 2, ects: 3, instructor: "ENG", shift: 3, hour: 15, len: 2, room: "Yabancı Diller Y-104",
    description: "Academic reading, writing and presentation skills." },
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

    const insInstructor = db.prepare(
      "INSERT INTO instructors (name, title, email, office, office_hours) VALUES (?,?,?,?,?)");
    const instructorId: Record<string, number> = {};
    for (const i of INSTRUCTORS) {
      instructorId[i.key] = Number(insInstructor.run(i.name, i.title, i.email, i.office, i.hours).lastInsertRowid);
    }

    const insCourse = db.prepare(
      "INSERT INTO courses (code, name, term, absence_limit, credits, ects, description, instructor_id) VALUES (?,?,?,?,?,?,?,?)");
    const courseId: Record<string, number> = {};
    for (const c of COURSES) {
      courseId[c.code] = Number(insCourse.run(
        c.code, c.name, TERM, c.limit, c.credits, c.ects, c.description, instructorId[c.instructor]).lastInsertRowid);
    }

    const insEnroll = db.prepare("INSERT INTO enrollments (student_id, course_id) VALUES (?,?)");
    const insSession = db.prepare("INSERT INTO class_sessions (course_id, starts_at, ends_at, room) VALUES (?,?,?,?)");
    const insAtt = db.prepare("INSERT INTO attendance (session_id, student_id, status) VALUES (?,?,?)");
    const insItem = db.prepare(
      "INSERT INTO grade_items (course_id, title, kind, weight, max_score, is_final, graded_at) VALUES (?,?,?,?,100,?,?)");
    const insGrade = db.prepare("INSERT INTO grades (grade_item_id, student_id, score) VALUES (?,?,?)");

    for (const c of COURSES) {
      const cid = courseId[c.code];
      for (const s of STUDENTS) insEnroll.run(studentId[s.no], cid);

      // 10 weekly sessions per course, on its own weekday (shift) and hour: 5 past, 5 future.
      const sessionIds: { id: number; past: boolean }[] = [];
      for (let i = 0; i < 10; i++) {
        const offset = (i - 4.5) * 7 + c.shift;
        const start = atTime(offset, c.hour, 0);
        const end = atTime(offset, c.hour + c.len, 0);
        const id = Number(insSession.run(cid, start, end, c.room).lastInsertRowid);
        sessionIds.push({ id, past: new Date(start).getTime() < now.getTime() });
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
      "INSERT INTO deadlines (course_id, title, kind, due_at, location, notes, duration_minutes) VALUES (?,?,?,?,?,?,?)");
    const dl = (...a: [number, string, string, string, string | null, string | null, number | null]) =>
      Number(insDl.run(...a).lastInsertRowid);
    const hall = "Mühendislik Fakültesi A-201";
    dl(courseId.MAT101, "Problem Set 5", "assignment", dueAt(2), null, "Submit via the course portal", null);
    dl(courseId.BIL102, "Course Project", "project", dueAt(9), null, "Demo in lab session", null);
    const fizMid = dl(courseId.FIZ101, "Midterm 2", "exam", examAt(10), hall, "Bring student ID", 90);
    const matMid = dl(courseId.MAT101, "Midterm 2", "exam", examAt(12), hall, "Calculators not allowed", 120);
    dl(courseId.ENG101, "Essay 1", "assignment", dueAt(-3), null, null, null);
    const engFin = dl(courseId.ENG101, "Final Exam", "exam", examAt(30), hall, null, 100);

    // Exam seats (each student sees only their own).
    const insSeat = db.prepare("INSERT INTO exam_seats (deadline_id, student_id, seat) VALUES (?,?,?)");
    STUDENTS.forEach((s, i) => {
      insSeat.run(fizMid, studentId[s.no], `B${12 + i * 3}`);
      insSeat.run(matMid, studentId[s.no], `C${4 + i * 5}`);
      insSeat.run(engFin, studentId[s.no], `A${7 + i * 2}`);
    });

    // Course materials, one item per week so far plus extras.
    const insMat = db.prepare(
      "INSERT INTO course_materials (course_id, title, kind, url, week, published_at) VALUES (?,?,?,?,?,?)");
    const TOPICS: Record<string, string[]> = {
      MAT101: ["Limits", "Continuity", "Derivatives", "Chain rule", "Applications of derivatives"],
      FIZ101: ["Kinematics", "Newton's laws", "Work and energy", "Momentum", "Rotation"],
      BIL102: ["Variables and types", "Conditionals", "Loops", "Functions", "Lists and files"],
      ENG101: ["Academic reading", "Paragraph structure", "Citing sources", "Essay outlines", "Presentations"],
    };
    for (const c of COURSES) {
      TOPICS[c.code].forEach((topic, w) => {
        insMat.run(courseId[c.code], `Week ${w + 1}: ${topic}`, "slides",
          `https://lms.paumcp.example/${c.code.toLowerCase()}/week${w + 1}.pdf`, w + 1, atTime((w - 4.5) * 7 + c.shift, c.hour + c.len, 0));
      });
    }
    insMat.run(courseId.MAT101, "Midterm 2 practice problems", "notes", "https://lms.paumcp.example/mat101/midterm2-practice.pdf", 5, atTime(-2, 18, 0));
    insMat.run(courseId.FIZ101, "Lab 6 handout", "reading", "https://lms.paumcp.example/fiz101/lab6.pdf", 5, atTime(-2, 16, 0));
    insMat.run(courseId.BIL102, "Recorded lecture: Lists and files", "video", "https://lms.paumcp.example/bil102/week5-video", 5, atTime(-1, 20, 0));

    // Transcripts from earlier terms (2025-2026), for GPA.
    const insDone = db.prepare(
      "INSERT INTO completed_courses (student_id, code, name, credits, term, letter) VALUES (?,?,?,?,?,?)");
    const TRANSCRIPT: Record<string, [string, string, number, string, string][]> = {
      "20230001": [["MAT100", "Pre-Calculus", 3, "2025-2026 Fall", "CB"], ["TUR101", "Turkish Language I", 2, "2025-2026 Fall", "BA"],
        ["ATA101", "Atatürk's Principles I", 2, "2025-2026 Fall", "BB"], ["FIZ100", "Physics Fundamentals", 3, "2025-2026 Spring", "DC"],
        ["BIL101", "Computer Literacy", 3, "2025-2026 Spring", "BB"]],
      "20230002": [["MAT100", "Pre-Calculus", 3, "2025-2026 Fall", "AA"], ["TUR101", "Turkish Language I", 2, "2025-2026 Fall", "BA"],
        ["ATA101", "Atatürk's Principles I", 2, "2025-2026 Fall", "AA"], ["FIZ100", "Physics Fundamentals", 3, "2025-2026 Spring", "BA"],
        ["BIL101", "Computer Literacy", 3, "2025-2026 Spring", "AA"]],
      "20230003": [["MAT100", "Pre-Calculus", 3, "2025-2026 Fall", "CC"], ["TUR101", "Turkish Language I", 2, "2025-2026 Fall", "AA"],
        ["ATA101", "Atatürk's Principles I", 2, "2025-2026 Fall", "BA"], ["FIZ100", "Physics Fundamentals", 3, "2025-2026 Spring", "CB"],
        ["BIL101", "Computer Literacy", 3, "2025-2026 Spring", "BB"]],
    };
    for (const s of STUDENTS) for (const t of TRANSCRIPT[s.no]) insDone.run(studentId[s.no], ...t);

    // Campus-wide academic calendar (dates in campus time).
    const dateAt = (days: number) => toLocalText(new Date(now.getTime() + days * DAY), config.campusTz).slice(0, 10);
    const insEvent = db.prepare(
      "INSERT INTO calendar_events (title, kind, starts_on, ends_on, notes) VALUES (?,?,?,?,?)");
    insEvent.run("Fall term", "term", dateAt(-75), dateAt(45), "Classes run until the last day of the final exam week.");
    insEvent.run("Add/drop period", "registration", dateAt(-75), dateAt(-68), "Course changes via the student portal.");
    insEvent.run("Course withdrawal deadline", "registration", dateAt(5), dateAt(5), "Last day to withdraw from a course with a W grade.");
    insEvent.run("Midterm exam week", "exam_week", dateAt(8), dateAt(14), null);
    insEvent.run("Campus career fair", "event", dateAt(6), dateAt(6), "Kongre ve Kültür Merkezi, 10:00-17:00.");
    insEvent.run("New Year's Day", "holiday", dateAt(34), dateAt(34), "No classes.");
    insEvent.run("Final exam week", "exam_week", dateAt(30), dateAt(42), null);
    insEvent.run("Spring term registration", "registration", dateAt(52), dateAt(56), "Advisor approval required.");

    // Announcements: campus-wide (course_id NULL) and per course.
    const insAnn = db.prepare(
      "INSERT INTO announcements (course_id, title, body, author, published_at) VALUES (?,?,?,?,?)");
    insAnn.run(null, "Library open 24/7 during exam weeks", "The central library stays open around the clock from the start of midterm week.", "Kütüphane", atTime(-1, 9, 30));
    insAnn.run(courseId.FIZ101, "Lab 6 moved", "This week's lab is moved to Fen Fakültesi Lab-2. Same time.", "Doç. Dr. Zeynep Arslan", atTime(-2, 16, 0));
    insAnn.run(courseId.MAT101, "Midterm 2 topics", "Midterm 2 covers chapters 4-6: derivatives and their applications.", "Prof. Dr. Ahmet Öztürk", atTime(-3, 11, 0));
    insAnn.run(courseId.BIL102, "Project teams due", "Send your project team list by email before Friday.", "Dr. Öğr. Üyesi Can Şahin", atTime(-5, 14, 0));
    insAnn.run(null, "Shuttle schedule change", "Campus shuttles run every 15 minutes between 07:30 and 10:00 starting Monday.", "Öğrenci İşleri", atTime(-20, 10, 0));

    // Cafeteria menu for the next 7 days.
    const insMenu = db.prepare(
      "INSERT INTO cafeteria_menu (date, meal, items, calories, vegetarian_option) VALUES (?,?,?,?,?)");
    const LUNCH = [
      ["Mercimek çorbası", "Tavuk sote", "Bulgur pilavı", "Ayran"],
      ["Ezogelin çorbası", "Karnıyarık", "Pirinç pilavı", "Cacık"],
      ["Domates çorbası", "Izgara köfte", "Patates püresi", "Mevsim salata"],
      ["Yayla çorbası", "Etli nohut", "Pirinç pilavı", "Turşu"],
      ["Tarhana çorbası", "Fırın makarna", "Yoğurt", "Sütlaç"],
      ["Sebze çorbası", "Tavuk döner", "Bulgur pilavı", "Ayran"],
      ["Mercimek çorbası", "Mantı", "Mevsim salata", "Revani"],
    ];
    const VEG = ["Zeytinyağlı fasulye", "İmam bayıldı", "Sebzeli güveç", "Nohut yemeği", "Mücver", "Falafel", "Ispanaklı börek"];
    for (let d = 0; d < 7; d++) {
      insMenu.run(dateAt(d), "breakfast", JSON.stringify(["Beyaz peynir", "Zeytin", "Haşlanmış yumurta", "Simit", "Çay"]), 550, null);
      insMenu.run(dateAt(d), "lunch", JSON.stringify(LUNCH[d]), 900, VEG[d]);
      insMenu.run(dateAt(d), "dinner", JSON.stringify(LUNCH[(d + 3) % 7]), 850, VEG[(d + 3) % 7]);
    }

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
