import { readFileSync } from "node:fs";
import express from "express";
import { rateLimit, type Options as RateLimitOptions } from "express-rate-limit";
import type { DatabaseSync } from "node:sqlite";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PaumcpOAuthProvider, type LoginForm } from "./auth/provider.js";
import { escapeHtml } from "./auth/loginPage.js";
import { SqliteDataSource } from "./data/sqlite.js";
import { createMcpServer } from "./mcp/server.js";

export type AppOptions = {
  db: DatabaseSync;
  publicUrl: string;
  /** Clock for the MCP tools (deadline windows, past/future sessions). OAuth expiry uses the real clock. */
  now?: () => Date;
  /** Overrides for the POST /login limiter. Default: 20 failed attempts per 15 minutes per IP (successful sign-ins don't count). */
  loginRateLimit?: Partial<RateLimitOptions>;
};

export function createApp({ db, publicUrl, now, loginRateLimit }: AppOptions): express.Express {
  const base = publicUrl.replace(/\/+$/, "");
  const mcpUrl = new URL(`${base}/mcp`);
  const provider = new PaumcpOAuthProvider(db);
  const ds = new SqliteDataSource(db);

  const app = express();

  app.use(mcpAuthRouter({
    provider,
    issuerUrl: new URL(base),
    resourceServerUrl: mcpUrl,
    resourceName: "PAUMCP",
  }));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    skipSuccessfulRequests: true, // a 302 redirect is a success; judges share one venue IP
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: "Too many sign-in attempts. Please wait a few minutes and try again.",
    ...loginRateLimit,
  });

  app.post("/login", loginLimiter, express.urlencoded({ extended: false }), async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string) : undefined);
    const form: LoginForm = {
      client_id: str("client_id"), redirect_uri: str("redirect_uri"), state: str("state"),
      code_challenge: str("code_challenge"), scopes: str("scopes"),
      student_no: str("student_no"), password: str("password"),
    };
    const result = await provider.login(form);
    res.setHeader("Cache-Control", "no-store");
    if (result.kind === "redirect") {
      res.redirect(302, result.location);
    } else if (result.kind === "page") {
      res.status(result.status).type("html").send(result.html);
    } else {
      res.status(400).type("html").send(`<!doctype html><title>PAUMCP</title><p>${escapeHtml(result.message)}</p>`);
    }
  });

  const landingHtml = readFileSync(new URL("./landing/index.html", import.meta.url), "utf8")
    .replaceAll("{{MCP_URL}}", escapeHtml(mcpUrl.href));
  app.get("/", (_req, res) => {
    res.set("Cache-Control", "public, max-age=300").type("html").send(landingHtml);
  });

  const bearer = requireBearerAuth({
    verifier: provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
  });

  app.post("/mcp", bearer, express.json(), async (req, res) => {
    const server = createMcpServer(ds, now);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP request failed:", err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  const methodNotAllowed: express.RequestHandler = (_req, res) => {
    res.status(405).set("Allow", "POST").json({
      jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null,
    });
  };
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  return app;
}
