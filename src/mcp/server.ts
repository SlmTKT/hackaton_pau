import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CampusDataSource } from "../data/source.js";
import { registerTools } from "./tools.js";

const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export function createMcpServer(ds: CampusDataSource, now: () => Date = () => new Date()): McpServer {
  const server = new McpServer({ name: "paumcp", version });
  registerTools(server, ds, now);
  return server;
}
