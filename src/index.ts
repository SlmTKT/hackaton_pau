import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openDb } from "./data/db.js";
import { seed } from "./data/seed.js";
import { createApp } from "./app.js";
import { config } from "./config.js";

if (config.dbPath !== ":memory:") mkdirSync(dirname(config.dbPath), { recursive: true });
const db = openDb(config.dbPath);
const { n } = db.prepare("SELECT COUNT(*) AS n FROM students").get() as { n: number };
if (n === 0) {
  seed(db, new Date());
  console.log("Seeded demo data.");
}

const app = createApp({ db, publicUrl: config.publicUrl });
app.set("trust proxy", 1);
app.listen(config.port, () => {
  console.log(`PAUMCP listening on port ${config.port} (public URL ${config.publicUrl})`);
});
