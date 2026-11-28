import { describe, it, expect, beforeEach } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/data/db.js";
import { seed } from "../src/data/seed.js";
import { SqliteDataSource } from "../src/data/sqlite.js";
import { verifyPassword } from "../src/auth/password.js";

const NOW = new Date("2026-11-28T09:00:00+03:00");
const DAY = 24 * 60 * 60 * 1000;

let db: DatabaseSync;
let ds: SqliteDataSource;

beforeEach(() => {
  db = openDb(":memory:");
  seed(db, NOW);
  ds = new SqliteDataSource(db);
});

describe("password", () => {
  it("verifies the seeded password and rejects a wrong one (async)", async () => {
    const s = ds.findStudentByNo("20230001")!;
    const pending = verifyPassword("paumcp2026", s.passwordHash);
    expect(pending).toBeInstanceOf(Promise);
    expect(await pending).toBe(true);
    expect(await verifyPassword("wrong", s.passwordHash)).toBe(false);
    expect(await verifyPassword("paumcp2026", "garbage")).toBe(false);
  });
  it("returns undefined for an unknown student number", () => {
    expect(ds.findStudentByNo("99999999")).toBeUndefined();
  });
});

describe("enrollment scoping", () => {
  it("lists the four seeded courses for Ayşe", () => {
    const ayse = ds.findStudentByNo("20230001")!;
    expect(ds.listCourses(ayse.id).map((c) => c.code).sort()).toEqual([
      "BIL102", "ENG101", "FIZ101", "MAT101",
    ]);
  });

  it("never exposes a course the student is not enrolled in", () => {
    const ayse = ds.findStudentByNo("20230001")!;
    const info = db
      .prepare("INSERT INTO courses (code, name, term, absence_limit) VALUES ('TAR201','History','2026-2027 Güz',3)")
      .run();
    const tarId = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO deadlines (course_id, title, kind, due_at) VALUES (?, 'Essay', 'assignment', ?)")
      .run(tarId, new Date(NOW.getTime() + DAY).toISOString());
    db.prepare("INSERT INTO class_sessions (course_id, starts_at, ends_at) VALUES (?, ?, ?)")
      .run(tarId, new Date(NOW.getTime() - DAY).toISOString(), new Date(NOW.getTime() - DAY + 3600e3).toISOString());
    db.prepare("INSERT INTO class_sessions (course_id, starts_at, ends_at) VALUES (?, ?, ?)")
      .run(tarId, new Date(NOW.getTime() + DAY).toISOString(), new Date(NOW.getTime() + DAY + 3600e3).toISOString());
    db.prepare("INSERT INTO announcements (course_id, title, body, author, published_at) VALUES (?, 'TAR news', 'x', 'y', ?)")
      .run(tarId, new Date(NOW.getTime() - DAY).toISOString());
    db.prepare("INSERT INTO course_materials (course_id, title, kind, url, published_at) VALUES (?, 'TAR slides', 'slides', 'https://x', ?)")
      .run(tarId, new Date(NOW.getTime() - DAY).toISOString());

    expect(ds.listCourses(ayse.id).map((c) => c.code)).not.toContain("TAR201");
    const dl = ds.listDeadlines(ayse.id, NOW.toISOString(), new Date(NOW.getTime() + 14 * DAY).toISOString());
    expect(dl.map((d) => d.courseCode)).not.toContain("TAR201");
    expect(ds.listSessions(ayse.id, tarId)).toEqual([]);
    expect(ds.listGradeItems(ayse.id, tarId)).toEqual([]);
    expect(ds.getCourseDetails(ayse.id, tarId)).toBeUndefined();
    const week = [NOW.toISOString(), new Date(NOW.getTime() + 7 * DAY).toISOString()] as const;
    expect(ds.listSchedule(ayse.id, ...week).map((s) => s.courseCode)).not.toContain("TAR201");
    const recent = [new Date(NOW.getTime() - 30 * DAY).toISOString(), NOW.toISOString()] as const;
    expect(ds.listAnnouncements(ayse.id, ...recent).map((a) => a.title)).not.toContain("TAR news");
    expect(ds.listMaterials(ayse.id, tarId)).toEqual([]);
  });
});

describe("deadlines", () => {
  it("returns only the window, sorted ascending, with locations", () => {
    const ayse = ds.findStudentByNo("20230001")!;
    const to = new Date(NOW.getTime() + 14 * DAY).toISOString();
    const dl = ds.listDeadlines(ayse.id, NOW.toISOString(), to);
    expect(dl.map((d) => d.kind)).toEqual(["assignment", "project", "exam", "exam"]);
    const times = dl.map((d) => d.dueAt);
    expect([...times].sort()).toEqual(times);
    expect(times.every((t) => t >= NOW.toISOString() && t <= to)).toBe(true);
    expect(dl.find((d) => d.kind === "exam")!.location).toBe("Mühendislik Fakültesi A-201");
  });

  it("filters by kind and course", () => {
    const ayse = ds.findStudentByNo("20230001")!;
    const to = new Date(NOW.getTime() + 60 * DAY).toISOString();
    expect(ds.listDeadlines(ayse.id, NOW.toISOString(), to, undefined, "exam")).toHaveLength(6); // 2 x Vize 2 + 4 finals
    const mat = ds.listCourses(ayse.id).find((c) => c.code === "MAT101")!;
    expect(
      ds.listDeadlines(ayse.id, NOW.toISOString(), to, mat.id).every((d) => d.courseCode === "MAT101"),
    ).toBe(true);
  });
});

describe("grades", () => {
  it("shows Vize 1 45 and ungraded Final for Ayşe MAT101", () => {
    const ayse = ds.findStudentByNo("20230001")!;
    const mat = ds.listCourses(ayse.id).find((c) => c.code === "MAT101")!;
    const items = ds.listGradeItems(ayse.id, mat.id);
    expect(items).toHaveLength(5);
    expect(items.find((i) => i.title === "Vize 2")).toMatchObject({ score: null, weight: 20, kind: "exam" });
    expect(items.find((i) => i.title === "Vize 1")).toMatchObject({ score: 45, weight: 30, kind: "exam" });
    expect(items.find((i) => i.title === "Kısa Sınav 1")!.score).toBe(60);
    expect(items.find((i) => i.title === "Final")).toMatchObject({ score: null, isFinal: true, weight: 30 });
    expect(items.find((i) => i.title === "Ödev")!.score).toBeNull();
  });
});

describe("attendance", () => {
  it("gives Ayşe FIZ101 3 missed + 1 partial among past sessions, limit 4", () => {
    const ayse = ds.findStudentByNo("20230001")!;
    const fiz = ds.listCourses(ayse.id).find((c) => c.code === "FIZ101")!;
    expect(fiz.absenceLimit).toBe(4);
    const sessions = ds.listSessions(ayse.id, fiz.id);
    expect(sessions).toHaveLength(10);
    const past = sessions.filter((s) => s.startsAt < NOW.toISOString());
    const future = sessions.filter((s) => s.startsAt >= NOW.toISOString());
    expect(past.length).toBe(6); // weeks -5..0; this week's Wednesday class already happened
    expect(past.every((s) => s.status !== null)).toBe(true);
    expect(future.every((s) => s.status === null)).toBe(true);
    expect(past.filter((s) => s.status === "missed")).toHaveLength(3);
    expect(past.filter((s) => s.status === "partial")).toHaveLength(1);
  });
});
