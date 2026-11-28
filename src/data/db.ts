import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const SCHEMA_URL = new URL("./schema.sql", import.meta.url);

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(SCHEMA_URL, "utf8"));
  return db;
}
