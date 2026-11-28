import { describe, it, expect, beforeEach } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openDb } from "../src/data/db.js";
import { seed } from "../src/data/seed.js";
import { SqliteDataSource } from "../src/data/sqlite.js";
import { createMcpServer } from "../src/mcp/server.js";

const NOW = new Date("2026-11-28T09:00:00+03:00");
const DAY = 24 * 60 * 60 * 1000;

let db: DatabaseSync;
let ds: SqliteDataSource;
let ayseId: number;

beforeEach(() => {
  db = openDb(":memory:");
  seed(db, NOW);
  ds = new SqliteDataSource(db);
  ayseId = ds.findStudentByNo("20230001")!.id;
});

async function connect(studentId?: number) {
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  if (studentId !== undefined) {
    const send = clientT.send.bind(clientT);
    clientT.send = (msg, opts) =>
      send(msg, {
        ...opts,
        authInfo: { token: "t", clientId: "c", scopes: [], extra: { studentId } },
      });
  }
  const server = createMcpServer(ds, () => NOW);
  await server.connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  return client;
}

async function callAs(studentId: number | undefined, name: string, args: Record<string, unknown> = {}) {
  const client = await connect(studentId);
  return (await client.callTool({ name, arguments: args })) as any;
}

describe("tools", () => {
  it("lists exactly the seventeen tools, all read-only", async () => {
    const client = await connect(ayseId);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "contact_instructor", "find_free_time", "get_academic_calendar", "get_cafeteria_menu",
      "get_campus_announcements", "get_course_info", "get_course_materials", "get_exam_schedule",
      "get_gpa", "get_my_attendance", "get_my_grades", "get_my_schedule", "get_upcoming_deadlines",
      "list_my_courses", "weekly_briefing", "what_if_grade", "whoami",
    ]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("whoami returns the signed-in student", async () => {
    const r = await callAs(ayseId, "whoami");
    expect(r.structuredContent.studentNo).toBe("20230001");
    expect(r.structuredContent.courseCount).toBe(4);
  });

  it("list_my_courses lists enrolled courses", async () => {
    const r = await callAs(ayseId, "list_my_courses");
    expect(r.structuredContent.courses.map((c: any) => c.code).sort()).toEqual([
      "BIL102", "ENG101", "FIZ101", "MAT101",
    ]);
  });

  it("attendance for FIZ101 is at risk, without sessions by default", async () => {
    const r = await callAs(ayseId, "get_my_attendance", { course: "FIZ101" });
    const c = r.structuredContent.courses[0];
    expect(c.atRisk).toBe(true);
    expect(c.sessions).toBeUndefined();
    expect(r.content[0].text).toContain("AT RISK");
  });

  it("attendance includes sessions with offset dates when requested", async () => {
    const r = await callAs(ayseId, "get_my_attendance", { course: "FIZ101", include_sessions: true });
    const s = r.structuredContent.courses[0].sessions;
    expect(s.length).toBeGreaterThan(0);
    expect(s[0].startsAt).toMatch(/\+03:00$/);
  });

  it("attendance text lists each session when requested", async () => {
    const r = await callAs(ayseId, "get_my_attendance", { course: "FIZ101", include_sessions: true });
    const text = r.content[0].text as string;
    expect(text).toMatch(/\d{4}-\d{2}-\d{2} 13:00 missed/);
    expect(text).toContain("attended");
    expect(text).toContain("partial");
    const plain = await callAs(ayseId, "get_my_attendance", { course: "FIZ101" });
    expect(plain.content[0].text).not.toMatch(/\d{2}:\d{2} (missed|attended)/);
  });

  it("grades for MAT101 need 53 on the final", async () => {
    const r = await callAs(ayseId, "get_my_grades", { course: "MAT101" });
    expect(r.structuredContent.courses[0].requiredOnFinal).toBe(53);
    expect(r.content[0].text).toContain("Vize 1 (exam, 30%): 45/100");
    expect(r.content[0].text).toContain("Final (exam, 30%): not graded");
  });

  it("deadlines default window: 4 items, none past, none at +30d", async () => {
    const r = await callAs(ayseId, "get_upcoming_deadlines");
    const d = r.structuredContent.deadlines;
    expect(d).toHaveLength(4);
    for (const x of d) {
      const t = new Date(x.dueAt).getTime();
      expect(t).toBeGreaterThanOrEqual(NOW.getTime());
      expect(t).toBeLessThan(NOW.getTime() + 20 * DAY);
      expect(x.dueAt).toMatch(/\+03:00$/);
    }
    expect(r.structuredContent.from).toMatch(/\+03:00$/);
  });

  it("deadlines filter by kind", async () => {
    const r = await callAs(ayseId, "get_upcoming_deadlines", { kind: "exam" });
    expect(r.structuredContent.deadlines).toHaveLength(2);
    expect(r.content[0].text).toContain("Vize 2 (exam) · Mühendislik Fakültesi A-201 · Öğrenci kimliğinizi getirin");
  });

  it("deadlines reject to < from", async () => {
    const r = await callAs(ayseId, "get_upcoming_deadlines", { from: "2026-12-10", to: "2026-12-01" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe("'to' must be after 'from'.");
  });

  it("date-only 'to' covers the whole Istanbul day", async () => {
    const all = await callAs(ayseId, "get_upcoming_deadlines", {});
    const first = all.structuredContent.deadlines[0].dueAt as string; // "YYYY-MM-DDT.."
    const day = first.slice(0, 10);
    const r = await callAs(ayseId, "get_upcoming_deadlines", { from: day, to: day });
    expect(r.structuredContent.deadlines.length).toBeGreaterThan(0);
    expect(r.structuredContent.to).toBe(`${day}T23:59:59+03:00`);
  });

  it("unknown / not-enrolled course is an error", async () => {
    const r = await callAs(ayseId, "get_my_attendance", { course: "TAR201" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe("You are not enrolled in a course matching 'TAR201'.");
  });

  it("no auth → Not signed in.", async () => {
    for (const name of ["whoami", "list_my_courses", "get_my_attendance", "get_my_grades", "get_upcoming_deadlines"]) {
      const r = await callAs(undefined, name);
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toBe("Not signed in.");
    }
  });
});

describe("grades explain their assumption", () => {
  it("says which items are assumed and gives the worst case", async () => {
    const r = await callAs(ayseId, "get_my_grades", { course: "MAT101" });
    const c = r.structuredContent.courses[0];
    expect(c.assumedItems).toEqual(["Ödev", "Vize 2"]);
    expect(c.pointsSoFar).toBeCloseTo(19.5, 1); // 45*0.3 + 60*0.1
    expect(c.requiredOnFinalIfOthersZero).toBeGreaterThan(c.requiredOnFinal);
    expect(r.content[0].text).toMatch(/Points so far: 19\.5 of 40\. This assumes Ödev and Vize 2 at your current average; if they score 0, you would need \d+(\.\d)? on the final\./);
  });
});
