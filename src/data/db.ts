import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const SCHEMA_URL = new URL("./schema.sql", import.meta.url);

/** Bump when campus tables change; startup re-seeds demo data when the stored version is older. */
export const SCHEMA_VERSION = 7;

/** Demo campus tables, children first. OAuth tables are not listed, so sign-ins survive a re-seed. */
export const CAMPUS_TABLES = [
  "ad_impressions", "sponsored_offers", "advertisers",
  "attendance", "grades", "exam_seats", "deadlines", "course_materials", "completed_courses", "announcements", "class_sessions", "grade_items",
  "enrollments", "courses", "instructors", "students", "calendar_events", "cafeteria_menu",
];

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  if (schemaVersion(db) < SCHEMA_VERSION && hasTable(db, "students")) {
    // Old layout: drop campus tables so the new schema can be created; caller re-seeds.
    for (const t of CAMPUS_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
  }
  db.exec(readFileSync(SCHEMA_URL, "utf8"));
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return db;
}

function schemaVersion(db: DatabaseSync): number {
  return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;
}
