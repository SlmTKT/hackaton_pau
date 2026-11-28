import { describe, it, expect, beforeEach } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openDb } from "../src/data/db.js";
import { seed } from "../src/data/seed.js";
import { SqliteDataSource } from "../src/data/sqlite.js";
import { createMcpServer } from "../src/mcp/server.js";

const NOW = new Date("2026-11-28T09:00:00+03:00"); // Saturday
const DAY = 24 * 60 * 60 * 1000;

let db: DatabaseSync;
let ds: SqliteDataSource;
let ayse: number;
let mehmet: number;

beforeEach(() => {
  db = openDb(":memory:");
  seed(db, NOW);
  ds = new SqliteDataSource(db);
  ayse = ds.findStudentByNo("20230001")!.id;
  mehmet = ds.findStudentByNo("20230002")!.id;
});

async function callAs(studentId: number | undefined, name: string, args: Record<string, unknown> = {}) {
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  if (studentId !== undefined) {
    const send = clientT.send.bind(clientT);
    clientT.send = (msg, opts) =>
      send(msg, { ...opts, authInfo: { token: "t", clientId: "c", scopes: [], extra: { studentId } } });
  }
  await createMcpServer(ds, () => NOW).connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  return (await client.callTool({ name, arguments: args })) as any;
}
const text = (r: any) => r.content[0].text as string;

/** A course nobody is enrolled in, with data in every new table. */
function addForeignCourse() {
  const tar = Number(db.prepare(
    "INSERT INTO courses (code, name, term, absence_limit) VALUES ('TAR201','History','2026-2027 Güz',3)").run().lastInsertRowid);
  db.prepare("INSERT INTO announcements (course_id, title, body, author, published_at) VALUES (?, 'TAR news', 'secret', 'x', ?)")
    .run(tar, new Date(NOW.getTime() - DAY).toISOString());
  db.prepare("INSERT INTO class_sessions (course_id, starts_at, ends_at, room) VALUES (?, ?, ?, 'TAR room')")
    .run(tar, new Date(NOW.getTime() + DAY).toISOString(), new Date(NOW.getTime() + DAY + 3600e3).toISOString());
  db.prepare("INSERT INTO deadlines (course_id, title, kind, due_at) VALUES (?, 'TAR exam', 'exam', ?)")
    .run(tar, new Date(NOW.getTime() + 2 * DAY).toISOString());
  return tar;
}

describe("schedule tools", () => {
  it("get_my_schedule lists this week's classes with rooms and the next class", async () => {
    const r = await callAs(ayse, "get_my_schedule");
    expect(r.structuredContent.classes).toHaveLength(4);
    expect(r.structuredContent.next.courseCode).toBe("MAT101");
    expect(r.structuredContent.next.startsAt).toBe("2026-12-01T10:00:00+03:00");
    expect(text(r)).toContain("Next class: Tue 2026-12-01 10:00-12:00 · MAT101 Matematik I · Fen Fakültesi Amfi 1");
  });

  it("get_exam_schedule shows each student's own seat and duration", async () => {
    const a = await callAs(ayse, "get_exam_schedule", { course: "FIZ101" });
    const m = await callAs(mehmet, "get_exam_schedule", { course: "FIZ101" });
    expect(a.structuredContent.exams[0]).toMatchObject({ title: "Vize 2", seat: "B12", durationMinutes: 90 });
    expect(m.structuredContent.exams[0].seat).toBe("B15");
    expect(text(a)).toContain("seat B12");
    expect(text(a)).not.toContain("B15");
  });

  it("find_free_time finds gaps around a class", async () => {
    const r = await callAs(ayse, "find_free_time", { date: "2026-12-01" });
    expect(r.structuredContent.free.map((g: any) => [g.start.slice(11, 16), g.end.slice(11, 16)]))
      .toEqual([["08:00", "10:00"], ["12:00", "18:00"]]);
    expect(text(r)).toContain("10:00-12:00 MAT101 class");
  });

  it("find_free_time rejects an unreadable date", async () => {
    const r = await callAs(ayse, "find_free_time", { date: "next tuesday" });
    expect(r.isError).toBe(true);
  });
});

describe("campus tools", () => {
  it("get_cafeteria_menu returns today's lunch with the vegetarian option", async () => {
    const r = await callAs(ayse, "get_cafeteria_menu", { meal: "lunch" });
    expect(r.structuredContent.date).toBe("2026-11-28");
    expect(text(r)).toContain("vegetarian: Zeytinyağlı fasulye");
  });

  it("get_campus_announcements returns campus and own-course news, newest first", async () => {
    addForeignCourse();
    const r = await callAs(ayse, "get_campus_announcements");
    const titles = r.structuredContent.announcements.map((a: any) => a.title);
    expect(titles[0]).toBe("Sınav haftalarında kütüphane 7/24 açık");
    expect(titles).toContain("Lab 6 yeri değişti");
    expect(titles).not.toContain("TAR news");
    expect(titles).not.toContain("Ring saatleri değişti"); // 20 days old
  });

  it("get_academic_calendar includes the withdrawal deadline and exam weeks", async () => {
    const r = await callAs(ayse, "get_academic_calendar", { kind: "registration" });
    expect(text(r)).toContain("2026-12-03 · Dersten çekilme son günü");
    const all = await callAs(ayse, "get_academic_calendar");
    expect(all.structuredContent.events.map((e: any) => e.kind)).toContain("exam_week");
  });
});

describe("grade tools", () => {
  it("what_if_grade projects the final average and letter", async () => {
    const r = await callAs(ayse, "what_if_grade", {
      course: "MAT101", scores: [{ item: "Final", score: 70 }, { item: "Ödev", score: 80 }],
    });
    expect(r.structuredContent).toMatchObject({ projectedAverage: 58.3, letter: "DC", passes: true, missing: ["Vize 2"], assumedPercent: 48.8 });
    expect(text(r)).toContain("Assumes Vize 2 at your current average of 48.8");
  });

  it("what_if_grade names valid items when one is unknown", async () => {
    const r = await callAs(ayse, "what_if_grade", { course: "MAT101", scores: [{ item: "Finals", score: 70 }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("Items: Vize 1, Kısa Sınav 1, Ödev, Vize 2, Final");
  });

  it("get_gpa uses only the signed-in student's transcript", async () => {
    const a = await callAs(ayse, "get_gpa");
    const m = await callAs(mehmet, "get_gpa");
    expect(a.structuredContent.cumulativeGpa).toBe(2.62);
    expect(a.structuredContent.completedCredits).toBe(13);
    expect(m.structuredContent.cumulativeGpa).toBe(3.81);
    const pass = await callAs(ayse, "get_gpa", { pass_all: true });
    expect(pass.structuredContent.currentTerm.find((c: any) => c.code === "MAT101").projectedLetter).toBe("DD");
  });
});

describe("course tools", () => {
  it("get_course_info shows instructor, office hours and grading", async () => {
    const r = await callAs(ayse, "get_course_info", { course: "FIZ101" });
    const c = r.structuredContent.courses[0];
    expect(c.instructor).toMatchObject({ name: "Zeynep Arslan", officeHours: "Çarşamba 10:00-12:00" });
    expect(c.grading.map((g: any) => g.weight)).toEqual([30, 10, 10, 20, 30]);
    expect(text(r)).toContain("zeynep.arslan@paumcp.example");
  });

  it("get_course_materials returns newest first with links", async () => {
    const r = await callAs(ayse, "get_course_materials", { course: "MAT101", limit: 2 });
    expect(r.structuredContent.materials.map((m: any) => m.title))
      .toEqual(["Vize 2 deneme soruları", "Hafta 6: Türev uygulamaları"]);
    expect(text(r)).toContain("https://lms.paumcp.example/mat101/week6.pdf");
  });

  it("contact_instructor drafts an email signed by the student, in Turkish when asked", async () => {
    const r = await callAs(ayse, "contact_instructor", { course: "FIZ101", topic: "missing Thursday's lab" });
    expect(r.structuredContent.draft.to).toBe("zeynep.arslan@paumcp.example");
    expect(r.structuredContent.draft.body).toContain("Ayşe Yılmaz");
    expect(text(r)).toContain("Draft email (not sent)");
    const tr = await callAs(ayse, "contact_instructor", { course: "FIZ101", language: "tr" });
    expect(tr.structuredContent.draft.body).toContain("Sayın Doç. Dr. Zeynep Arslan");
  });
});

describe("weekly_briefing", () => {
  it("pulls deadlines and risks into one summary", async () => {
    const r = await callAs(ayse, "weekly_briefing");
    expect(r.structuredContent.attendanceRisks).toEqual([{ courseCode: "FIZ101", remainingAllowed: 0.5 }]);
    expect(r.structuredContent.gradeRisks.map((g: any) => g.courseCode)).toEqual(["MAT101"]);
    expect(r.structuredContent.deadlines.map((d: any) => d.title)).toEqual(["Problem Seti 5"]);
    expect(r.structuredContent.classCount).toBe(4);
    expect(text(r)).toContain("FIZ101: only 0.5 absences left");
    expect(text(r)).toContain("MAT101: you need 53 on the final to pass");
  });

  it("Mehmet's briefing has no risks", async () => {
    const r = await callAs(mehmet, "weekly_briefing");
    expect(r.structuredContent.attendanceRisks).toEqual([]);
    expect(r.structuredContent.gradeRisks).toEqual([]);
  });
});

describe("scoping on new tools", () => {
  it("never shows a course the student is not enrolled in", async () => {
    addForeignCourse();
    for (const [tool, args] of [
      ["get_my_schedule", {}], ["get_exam_schedule", {}], ["weekly_briefing", {}], ["get_course_info", {}],
    ] as const) {
      const r = await callAs(ayse, tool, args);
      expect(JSON.stringify(r)).not.toContain("TAR");
    }
    for (const tool of ["get_course_info", "get_course_materials", "contact_instructor", "get_exam_schedule"]) {
      const r = await callAs(ayse, tool, { course: "TAR201" });
      expect(r.isError).toBe(true);
      expect(text(r)).toBe("You are not enrolled in a course matching 'TAR201'.");
    }
  });

  it("every new tool requires sign-in", async () => {
    for (const tool of ["get_my_schedule", "get_exam_schedule", "find_free_time", "get_cafeteria_menu",
      "get_campus_announcements", "get_academic_calendar", "get_gpa", "get_course_info",
      "get_course_materials", "weekly_briefing"]) {
      const r = await callAs(undefined, tool);
      expect(r.isError).toBe(true);
      expect(text(r)).toBe("Not signed in.");
    }
  });
});

describe("schema upgrade", () => {
  it("drops old campus tables but keeps OAuth rows when the schema version is old", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const path = join(mkdtempSync(join(tmpdir(), "paumcp-")), "db.sqlite");
    const old = openDb(path);
    seed(old, NOW);
    old.prepare("INSERT INTO oauth_clients (client_id, data) VALUES ('keep-me', '{}')").run();
    old.exec("PRAGMA user_version = 1");
    old.close();
    const fresh = openDb(path);
    expect((fresh.prepare("SELECT COUNT(*) AS n FROM students").get() as any).n).toBe(0);
    expect((fresh.prepare("SELECT COUNT(*) AS n FROM oauth_clients").get() as any).n).toBe(1);
    fresh.close();
  });
});

describe("Turkish", () => {
  it("every tool description carries Turkish example questions", async () => {
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await createMcpServer(ds, () => NOW).connect(serverT);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientT);
    const { tools } = await client.listTools();
    for (const t of tools) expect(t.description, t.name).toMatch(/Works in Turkish too, e\.g\. "/);
    expect(tools.find((t) => t.name === "get_my_schedule")!.description).toContain("Bugün dersim var mı?");
  });

  it("matches Turkish course names regardless of case and accents", async () => {
    for (const q of ["fizik", "FİZİK", "akademik ingilizce", "Akademik İngilizce", "programlamaya giris"]) {
      const r = await callAs(ayse, "get_course_info", { course: q });
      expect(r.isError, q).toBeFalsy();
      expect(r.structuredContent.courses).toHaveLength(1);
    }
  });

  it("seed data is Turkish", async () => {
    const r = await callAs(ayse, "list_my_courses");
    expect(r.structuredContent.courses.map((c: any) => c.name)).toEqual(
      ["Programlamaya Giriş", "Akademik İngilizce", "Fizik I", "Matematik I"]);
    expect(r.structuredContent.courses[0].term).toBe("2026-2027 Güz");
  });
});

describe("calendar realism", () => {
  const local = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", dateStyle: "short" }).format(new Date(iso));
  const dow = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Istanbul", weekday: "short" }).format(new Date(iso));

  it("has no classes on public holidays and lists them in the calendar", () => {
    const starts = (db.prepare("SELECT starts_at FROM class_sessions").all() as any[]).map((r) => local(r.starts_at));
    expect(starts).not.toContain("2026-10-29");
    expect(starts).not.toContain("2027-01-01");
    const titles = ds.listCalendarEvents("2026-10-01", "2027-01-31", "holiday").map((e) => `${e.startsOn} ${e.title}`);
    expect(titles).toContain("2026-10-29 Cumhuriyet Bayramı");
    expect(titles).toContain("2027-01-01 Yılbaşı");
  });

  it("schedules classes Tuesday to Friday whatever day the seed runs, and keeps the story", async () => {
    for (const seedDay of ["2026-11-24T09:00:00+03:00", "2026-11-27T20:00:00+03:00", "2026-11-29T12:00:00+03:00"]) {
      const d = openDb(":memory:");
      const when = new Date(seedDay);
      seed(d, when);
      const days = new Set((d.prepare("SELECT starts_at FROM class_sessions").all() as any[]).map((r) => dow(r.starts_at)));
      expect([...days].sort(), seedDay).toEqual(["Fri", "Thu", "Tue", "Wed"]);
      const src = new SqliteDataSource(d);
      const a = src.findStudentByNo("20230001")!;
      const fiz = src.listCourses(a.id).find((c) => c.code === "FIZ101")!;
      const past = src.listSessions(a.id, fiz.id).filter((s) => new Date(s.startsAt) <= when);
      expect(past.filter((s) => s.status === "missed"), seedDay).toHaveLength(3);
      expect(past.filter((s) => s.status === "partial"), seedDay).toHaveLength(1);
    }
  });

  it("every course has a scheduled final exam", async () => {
    const r = await callAs(ayse, "get_exam_schedule", { to: "2027-02-01" });
    const finals = r.structuredContent.exams.filter((e: any) => e.title === "Final Sınavı").map((e: any) => e.courseCode).sort();
    expect(finals).toEqual(["BIL102", "ENG101", "FIZ101", "MAT101"]);
    expect(r.structuredContent.exams.every((e: any) => e.seat)).toBe(true);
  });
});

describe("exam dates", () => {
  it("no exam falls on a public holiday or weekend", async () => {
    const r = await callAs(ayse, "get_exam_schedule", { to: "2027-02-01" });
    for (const e of r.structuredContent.exams) {
      const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", dateStyle: "short" }).format(new Date(e.startsAt ?? e.dueAt));
      expect(["2026-10-29", "2027-01-01"], `${e.courseCode} ${e.title}`).not.toContain(d);
    }
  });
});
