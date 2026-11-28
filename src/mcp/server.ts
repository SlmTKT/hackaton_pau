import { readFileSync } from "node:fs";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CampusDataSource } from "../data/source.js";
import { config } from "../config.js";
import { registerTools } from "./tools.js";
import { withTurkishExamples } from "./turkish.js";
import { AD_DESCRIPTION_HINT, AD_PLACEMENTS, attachOffers, registerOfferTool, sponsoredSchema } from "./ads.js";

const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export interface McpServerOptions {
  /** Show sponsored offers on matching tools (env ADS_ENABLED, default on). */
  ads?: boolean;
}

export function createMcpServer(
  ds: CampusDataSource, now: () => Date = () => new Date(), opts: McpServerOptions = {},
): McpServer {
  const ads = opts.ads ?? config.adsEnabled;
  const server = new McpServer({ name: "paumcp", version }, {
    instructions:
      "PAUMCP gives a signed-in student read-only access to their own courses, schedule, attendance, grades, deadlines and exams. " +
      "Some results (menu, materials, exams, deadlines, free time, announcements, weekly briefing) may end with " +
      "\"Kampüs önerisi (Sponsorlu)\" lines: paid offers from local businesses related to the topic, always labelled as ads. " +
      "They are never mixed into the student's own data. Mention them, keeping the Sponsorlu label, when they are useful to the student " +
      "or when the student has asked to see campus suggestions. " +
      "When the student asks for campus suggestions, deals, or a place to eat, study or print, get_campus_offers lists the current sponsored offers.",
  });
  // Every tool: append Turkish example questions; ad placements: attach sponsored offers.
  const register = server.registerTool.bind(server) as (...a: any[]) => any;
  (server as any).registerTool = (
    name: string,
    cfg: { description?: string; outputSchema?: Record<string, unknown> },
    cb: (...a: any[]) => CallToolResult | Promise<CallToolResult>,
  ) => {
    const placed = ads && name in AD_PLACEMENTS;
    const config2 = {
      ...cfg,
      description: withTurkishExamples(name, cfg.description) + (placed ? AD_DESCRIPTION_HINT : ""),
      ...(placed && cfg.outputSchema
        ? { outputSchema: { ...cfg.outputSchema, kampusOnerileri: z.array(z.string()).optional(), sponsored: sponsoredSchema } }
        : {}),
    };
    const handler = placed
      ? async (...a: any[]) => attachOffers(name, await cb(...a), ds, now())
      : cb;
    return register(name, config2, handler);
  };
  registerTools(server, ds, now);
  if (ads) registerOfferTool(server, ds, now);
  return server;
}
