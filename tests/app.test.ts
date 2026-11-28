import { describe, it, expect, beforeEach } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import request from "supertest";
import type { Express } from "express";
import { openDb } from "../src/data/db.js";
import { seed } from "../src/data/seed.js";
import { SqliteDataSource } from "../src/data/sqlite.js";
import { createApp } from "../src/app.js";

const NOW = new Date("2026-11-28T09:00:00+03:00");
const PUBLIC_URL = "http://localhost";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const PASSWORD = "paumcp2026";

let db: DatabaseSync;
let app: Express;

beforeEach(() => {
  db = openDb(":memory:");
  seed(db, NOW);
  app = createApp({ db, publicUrl: PUBLIC_URL, now: () => NOW });
});

const b64url = (b: Buffer) => b.toString("base64url");

async function register(redirectUris = [CALLBACK]) {
  const r = await request(app)
    .post("/register")
    .send({ redirect_uris: redirectUris, token_endpoint_auth_method: "none", client_name: "Claude <test>" });
  expect(r.status).toBe(201);
  return r.body.client_id as string;
}

function pkce() {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

async function getCode(clientId: string, studentNo: string, password = PASSWORD) {
  const { verifier, challenge } = pkce();
  const state = "st-" + b64url(randomBytes(6));
  const auth = await request(app).get("/authorize").query({
    client_id: clientId, redirect_uri: CALLBACK, response_type: "code",
    code_challenge: challenge, code_challenge_method: "S256", state,
  });
  expect(auth.status).toBe(200);
  expect(auth.text).toContain("Student number");
  const login = await request(app).post("/login").type("form").send({
    client_id: clientId, redirect_uri: CALLBACK, state, code_challenge: challenge, scopes: "",
    student_no: studentNo, password,
  });
  return { login, verifier, state };
}

async function exchange(clientId: string, code: string, verifier: string) {
  return request(app).post("/token").type("form").send({
    grant_type: "authorization_code", code, code_verifier: verifier,
    client_id: clientId, redirect_uri: CALLBACK,
  });
}

async function signIn(studentNo: string) {
  const clientId = await register();
  const { login, verifier, state } = await getCode(clientId, studentNo);
  expect(login.status).toBe(302);
  const loc = new URL(login.headers.location);
  expect(loc.origin + loc.pathname).toBe(CALLBACK);
  expect(loc.searchParams.get("state")).toBe(state);
  const code = loc.searchParams.get("code")!;
  expect(code).toBeTruthy();
  const tok = await exchange(clientId, code, verifier);
  expect(tok.status).toBe(200);
  return { clientId, code, verifier, tokens: tok.body as { access_token: string; refresh_token: string } };
}

async function callTool(token: string | undefined, name: string, args: Record<string, unknown> = {}) {
  const req = request(app)
    .post("/mcp")
    .set("Accept", "application/json, text/event-stream")
    .set("Content-Type", "application/json");
  if (token !== undefined) req.set("Authorization", `Bearer ${token}`);
  return req.send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
}

/** Pulls the JSON-RPC result out of a (possibly SSE-framed) /mcp response body. */
function rpcResult(r: { text: string }): any {
  const data = r.text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(data ? data.slice(5) : r.text).result;
}

describe("http app", () => {
  it("GET / serves the Turkish landing page with this server's MCP URL", async () => {
    const r = await request(app).get("/");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/text\/html/);
    expect(r.text).toContain('<html lang="tr">');
    expect(r.text).toContain(`${PUBLIC_URL}/mcp`);
    expect(r.text).not.toContain("{{MCP_URL}}");
  });

  it("serves authorization server metadata with a registration endpoint", async () => {
    const r = await request(app).get("/.well-known/oauth-authorization-server");
    expect(r.status).toBe(200);
    expect(r.body.registration_endpoint).toBe(`${PUBLIC_URL}/register`);
  });

  it("serves protected resource metadata for /mcp", async () => {
    const r = await request(app).get("/.well-known/oauth-protected-resource/mcp");
    expect(r.status).toBe(200);
    expect(r.body.resource).toBe(`${PUBLIC_URL}/mcp`);
  });

  it("login page shows the client name escaped and the consent text", async () => {
    const clientId = await register();
    const { challenge } = pkce();
    const r = await request(app).get("/authorize").query({
      client_id: clientId, redirect_uri: CALLBACK, response_type: "code",
      code_challenge: challenge, code_challenge_method: "S256", state: `"><script>x</script>`,
    });
    expect(r.status).toBe(200);
    expect(r.text).toContain("PAUMCP — Sign in");
    expect(r.text).toContain("Password");
    expect(r.text).toContain("Claude &lt;test&gt; wants to read your attendance, grades and deadlines. It cannot change anything.");
    expect(r.text).toContain("Allow");
    expect(r.text).toContain("İzin ver");
    expect(r.text).toContain("Demo accounts: 20230001 / paumcp2026");
    expect(r.text).not.toContain("<script>x</script>");
  });

  it("full flow as Ayşe: whoami returns her student number", async () => {
    const { tokens } = await signIn("20230001");
    const r = await callTool(tokens.access_token, "whoami");
    expect(r.status).toBe(200);
    expect(r.text).toContain("20230001");
  });

  it("Mehmet's token never yields Ayşe's data", async () => {
    const { tokens } = await signIn("20230002");
    for (const name of ["whoami", "get_my_grades", "get_my_attendance", "list_my_courses", "get_upcoming_deadlines"]) {
      const r = await callTool(tokens.access_token, name);
      expect(r.status).toBe(200);
      expect(r.text).not.toContain("20230001");
      expect(r.text).not.toContain("Ayşe");
      expect(r.text).not.toContain("ayse");
    }
    const who = await callTool(tokens.access_token, "whoami");
    expect(who.text).toContain("20230002");
    const grades = await callTool(tokens.access_token, "get_my_grades");
    expect(grades.text).toContain("MAT101");
    expect(grades.text).not.toContain('"isError":true');
    // Mehmet's own figures, not Ayşe's
    const mat = rpcResult(grades).structuredContent.courses.find((c: any) => c.courseCode === "MAT101");
    expect(mat.currentAverage).toBe(84);
    const att = await callTool(tokens.access_token, "get_my_attendance", { course: "FIZ101" });
    expect(rpcResult(att).structuredContent.courses[0].atRisk).toBe(false);
    const { tokens: ayse } = await signIn("20230001");
    const ayseGrades = await callTool(ayse.access_token, "get_my_grades", { course: "MAT101" });
    expect(rpcResult(ayseGrades).structuredContent.courses[0].currentAverage).toBe(48.8);
  });

  it("wrong password re-renders the page with a generic error and issues no code", async () => {
    const clientId = await register();
    const { login: wrong } = await getCode(clientId, "20230001", "nope");
    expect(wrong.status).toBe(401);
    expect(wrong.text).toContain("Student number or password is incorrect.");
    expect(wrong.headers.location).toBeUndefined();
    const { login: unknown } = await getCode(clientId, "29999999", "nope");
    expect(unknown.status).toBe(401);
    // Same body apart from the echoed state / challenge hidden fields.
    const strip = (s: string) => s.replace(/value="[^"]*"/g, 'value=""');
    expect(strip(unknown.text)).toBe(strip(wrong.text));
    const codes = db.prepare("SELECT COUNT(*) AS n FROM oauth_codes").get() as { n: number };
    expect(codes.n).toBe(0);
  });

  it("POST /login rejects an unregistered client or redirect_uri", async () => {
    const clientId = await register();
    const base = { state: "s", code_challenge: "c", scopes: "", student_no: "20230001", password: PASSWORD };
    const badClient = await request(app).post("/login").type("form")
      .send({ ...base, client_id: "nope", redirect_uri: CALLBACK });
    expect(badClient.status).toBe(400);
    expect(badClient.headers.location).toBeUndefined();
    const badRedirect = await request(app).post("/login").type("form")
      .send({ ...base, client_id: clientId, redirect_uri: "https://evil.example/cb" });
    expect(badRedirect.status).toBe(400);
    expect(badRedirect.headers.location).toBeUndefined();
    const codes = db.prepare("SELECT COUNT(*) AS n FROM oauth_codes").get() as { n: number };
    expect(codes.n).toBe(0);
  });

  it("POST /mcp without a token → 401 with resource_metadata in WWW-Authenticate", async () => {
    const r = await callTool(undefined, "whoami");
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toContain("resource_metadata");
    expect(r.headers["www-authenticate"]).toContain(`${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp`);
  });

  it("POST /mcp with a garbage token → 401", async () => {
    const r = await callTool("garbage", "whoami");
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toContain("resource_metadata");
  });

  it("POST /mcp with an expired token → 401", async () => {
    const ds = new SqliteDataSource(db);
    const id = ds.findStudentByNo("20230001")!.id;
    db.prepare("INSERT INTO oauth_tokens (token, kind, client_id, student_id, expires_at) VALUES (?,?,?,?,?)")
      .run("expired-token", "access", "c", id, Math.floor(Date.now() / 1000) - 10);
    const r = await callTool("expired-token", "whoami");
    expect(r.status).toBe(401);
  });

  it("a refresh token is not accepted as an access token", async () => {
    const { tokens } = await signIn("20230001");
    const r = await callTool(tokens.refresh_token, "whoami");
    expect(r.status).toBe(401);
  });

  it("reusing an authorization code → /token 400", async () => {
    const { clientId, code, verifier } = await signIn("20230001");
    const again = await exchange(clientId, code, verifier);
    expect(again.status).toBe(400);
  });

  it("refresh token rotates: new tokens work, old refresh token is rejected", async () => {
    const { clientId, tokens } = await signIn("20230001");
    const refresh = () => request(app).post("/token").type("form").send({
      grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId,
    });
    const r = await refresh();
    expect(r.status).toBe(200);
    expect(r.body.access_token).not.toBe(tokens.access_token);
    const who = await callTool(r.body.access_token, "whoami");
    expect(who.text).toContain("20230001");
    expect((await refresh()).status).toBe(400);
  });

  it("rate-limits POST /login per client: the (N+1)th attempt gets 429", async () => {
    const limited = createApp({ db, publicUrl: PUBLIC_URL, now: () => NOW, loginRateLimit: { limit: 3 } });
    const attempt = () => request(limited).post("/login").type("form").send({
      client_id: "nope", redirect_uri: CALLBACK, state: "s", code_challenge: "c",
      student_no: "20230001", password: "guess",
    });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).not.toBe(429);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.location).toBeUndefined();
  });

  it("POST /login allows 20 failed attempts per window by default", async () => {
    const attempt = () => request(app).post("/login").type("form").send({ client_id: "nope" });
    for (let i = 0; i < 20; i++) expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(429);
  });

  it("successful sign-ins do not count towards the limit (shared venue IP)", async () => {
    const limited = createApp({ db, publicUrl: PUBLIC_URL, now: () => NOW, loginRateLimit: { limit: 2 } });
    const clientId = (await request(limited).post("/register")
      .send({ redirect_uris: [CALLBACK], token_endpoint_auth_method: "none", client_name: "c" })).body.client_id;
    const good = () => request(limited).post("/login").type("form").send({
      client_id: clientId, redirect_uri: CALLBACK, state: "s", code_challenge: "c", scopes: "",
      student_no: "20230001", password: PASSWORD,
    });
    for (let i = 0; i < 5; i++) expect((await good()).status).toBe(302);
    // failed attempts are still limited
    const bad = () => request(limited).post("/login").type("form").send({
      client_id: clientId, redirect_uri: CALLBACK, state: "s", code_challenge: "c", scopes: "",
      student_no: "20230001", password: "nope",
    });
    expect((await bad()).status).toBe(401);
    expect((await bad()).status).toBe(401);
    expect((await bad()).status).toBe(429);
  });

  it("GET and DELETE /mcp → 405", async () => {
    expect((await request(app).get("/mcp")).status).toBe(405);
    expect((await request(app).delete("/mcp")).status).toBe(405);
  });
});
