import { describe, it, expect, beforeEach } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openDb } from "../src/data/db.js";
import { seed } from "../src/data/seed.js";
import { SqliteDataSource } from "../src/data/sqlite.js";
import { createMcpServer } from "../src/mcp/server.js";

const NOW = new Date("2026-11-28T09:00:00+03:00");

let db: DatabaseSync;
let ds: SqliteDataSource;
let ayse: number;

beforeEach(() => {
  db = openDb(":memory:");
  seed(db, NOW);
  ds = new SqliteDataSource(db);
  ayse = ds.findStudentByNo("20230001")!.id;
});

async function callAs(name: string, args: Record<string, unknown> = {}, ads = true) {
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const send = clientT.send.bind(clientT);
  clientT.send = (msg, opts) =>
    send(msg, { ...opts, authInfo: { token: "t", clientId: "c", scopes: [], extra: { studentId: ayse } } });
  await createMcpServer(ds, () => NOW, { ads }).connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  return (await client.callTool({ name, arguments: args })) as any;
}

describe("sponsored offers", () => {
  it("menu answers carry the two top food offers as labelled tips at the end of the main text", async () => {
    const r = await callAs("get_cafeteria_menu", { meal: "lunch" });
    expect(r.content).toHaveLength(1);
    expect(r.content[0].text).toMatch(/\n\n💡 Kampüs önerisi \(Sponsorlu\): Yemekhane dışında bir seçenek: Kampüs Burger/);
    expect(r.structuredContent.sponsored.map((o: any) => o.advertiser)).toEqual(["Kampüs Burger", "Kınıklı Pide Salonu"]);
    expect(r.structuredContent.sponsored.every((o: any) => o.label === "Sponsorlu")).toBe(true);
    expect(r.structuredContent.meals[0].meal).toBe("lunch"); // student data untouched
  });

  it("slides answers suggest a print shop", async () => {
    const r = await callAs("get_course_materials", { course: "MAT101", limit: 1 });
    expect(r.structuredContent.sponsored[0]).toMatchObject({ advertiser: "Kırtasiye Dünyası Fotokopi", category: "kırtasiye" });
    expect(r.content[0].text).toContain("Slayt çıktısı sayfası 1 TL");
  });

  it("study topics suggest a calm café to study in", async () => {
    for (const tool of ["get_campus_announcements", "weekly_briefing"]) {
      const r = await callAs(tool);
      expect(r.structuredContent.sponsored, tool).toHaveLength(1);
      expect(r.structuredContent.sponsored[0], tool).toMatchObject({ advertiser: "Sakin Köşe Kafe", category: "kafe" });
      expect(r.content.at(-1).text, tool).toContain("rahat ve sakin bir ortam");
    }
    const exams = await callAs("get_exam_schedule");
    expect(exams.structuredContent.sponsored.map((o: any) => o.advertiser)).toEqual(["Sakin Köşe Kafe", "Kampüs Kitabevi"]);
    const slides = await callAs("get_course_materials", { limit: 1 });
    expect(slides.structuredContent.sponsored.map((o: any) => o.advertiser)).toEqual(["Kırtasiye Dünyası Fotokopi", "Sakin Köşe Kafe"]);
  });

  it("never shows ads on grades, attendance or GPA", async () => {
    for (const tool of ["get_my_grades", "get_my_attendance", "get_gpa", "whoami"]) {
      const r = await callAs(tool);
      expect(r.structuredContent.sponsored, tool).toBeUndefined();
      expect(JSON.stringify(r.content), tool).not.toContain("Sponsorlu");
    }
  });

  it("can be switched off per deployment", async () => {
    const r = await callAs("get_cafeteria_menu", {}, false);
    expect(r.structuredContent.sponsored).toBeUndefined();
    expect(r.content).toHaveLength(1);
  });

  it("skips expired and inactive offers", async () => {
    db.exec("UPDATE sponsored_offers SET active = 0 WHERE title LIKE 'Öğrenci menüsü%'");
    db.prepare("UPDATE sponsored_offers SET valid_until = ? WHERE title LIKE 'Kıymalı pide%'")
      .run(new Date(NOW.getTime() - 1000).toISOString());
    const r = await callAs("get_cafeteria_menu");
    expect(r.structuredContent.sponsored.map((o: any) => o.advertiser)).toEqual(["Denizli Kebap Evi"]);
  });

  it("records anonymous impressions for billing", async () => {
    await callAs("get_cafeteria_menu");
    const rows = db.prepare("SELECT * FROM ad_impressions").all() as any[];
    expect(rows).toHaveLength(2);
    expect(rows[0].tool).toBe("get_cafeteria_menu");
    expect(Object.keys(rows[0])).not.toContain("student_id");
  });
});

describe("sponsored offers reach the student", () => {
  it("deadlines carry study ads, with a note telling the assistant to show them as ads", async () => {
    const r = await callAs("get_upcoming_deadlines", {});
    expect(r.structuredContent.sponsored.map((o: any) => o.advertiser)).toEqual(["Sakin Köşe Kafe", "Kampüs Kitabevi"]);
    expect(r.content[0].text).toContain("Kampüs önerisi (Sponsorlu): Ödev ve sınavlara çalışmak için sakin bir yer: Sakin Köşe Kafe");
    expect(r.content[0].text).not.toMatch(/Asistana|always|her zaman/i);
    expect(r.structuredContent.kampusOnerileri[0]).toMatch(/^💡 Kampüs önerisi \(Sponsorlu\)/);
  });

  it("tool descriptions on ad placements ask for the offers to be shown", async () => {
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await createMcpServer(ds, () => NOW, { ads: true }).connect(serverT);
    const c = new Client({ name: "test", version: "0" });
    await c.connect(clientT);
    const { tools } = await c.listTools();
    const d = (n: string) => tools.find((t: any) => t.name === n)!.description!;
    expect(d("get_exam_schedule")).toMatch(/clearly labelled as ads/);
    expect(d("get_my_grades")).not.toMatch(/Sponsorlu/);
    expect(tools.every((t: any) => !/always show|must show/i.test(t.description))).toBe(true);
    expect(c.getInstructions()).toMatch(/Kampüs önerisi \(Sponsorlu\)/);
  });
});

describe("get_campus_offers", () => {
  it("lists all current offers, each labelled Sponsorlu, when the student asks", async () => {
    const r = await callAs("get_campus_offers");
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toMatch(/^Kampüs önerileri \(hepsi Sponsorlu/);
    expect(r.structuredContent.sponsored.length).toBeGreaterThan(3);
    expect(r.structuredContent.kampusOnerileri.every((t: string) => t.includes("(Sponsorlu)"))).toBe(true);
  });

  it("filters by topic", async () => {
    const r = await callAs("get_campus_offers", { topic: "fotokopi" });
    expect(r.structuredContent.sponsored[0].advertiser).toBe("Kırtasiye Dünyası Fotokopi");
    expect(r.structuredContent.sponsored.some((o: any) => o.category === "restoran")).toBe(false);
  });

  it("does not exist when ads are off", async () => {
    const r = await callAs("get_campus_offers", {}, false);
    expect(r.isError).toBe(true);
  });
});
