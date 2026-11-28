export const PARTIAL_WEIGHT = 0.5;
export const AT_RISK_THRESHOLD = 1;
export const DEFAULT_PASS_MARK = 50;
export const DEFAULT_DEADLINE_WINDOW_DAYS = 14;

export const config = {
  port: Number(process.env.PORT ?? 3000),
  publicUrl: process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`,
  dbPath: process.env.DB_PATH ?? "./data/paumcp.db",
  campusTz: process.env.CAMPUS_TZ ?? "Europe/Istanbul",
  adsEnabled: (process.env.ADS_ENABLED ?? "true").toLowerCase() !== "false",
};

/** Campus day used by find_free_time (local hours). */
export const DAY_START_HOUR = 8;
export const DAY_END_HOUR = 18;
