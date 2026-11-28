import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CampusDataSource } from "../data/source.js";
import { registerTools } from "./tools.js";
import { withTurkishExamples } from "./turkish.js";

const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export function createMcpServer(ds: CampusDataSource, now: () => Date = () => new Date()): McpServer {
  const server = new McpServer({ name: "paumcp", version });
  // Append Turkish example questions to every tool description.
  const register = server.registerTool.bind(server) as (...a: any[]) => any;
  (server as any).registerTool = (name: string, config: { description?: string }, cb: unknown) =>
    register(name, { ...config, description: withTurkishExamples(name, config.description) }, cb);
  registerTools(server, ds, now);
  return server;
}
