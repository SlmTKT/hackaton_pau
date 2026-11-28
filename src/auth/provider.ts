import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Response } from "express";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type {
  OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { redirectUriMatches } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { SqliteDataSource } from "../data/sqlite.js";
import { verifyPassword } from "./password.js";
import { LOGIN_ERROR, renderLoginPage } from "./loginPage.js";

const CODE_TTL_S = 10 * 60;
const ACCESS_TTL_S = 60 * 60;
const REFRESH_TTL_S = 30 * 24 * 60 * 60;

const nowS = () => Math.floor(Date.now() / 1000);
const newToken = () => randomBytes(32).toString("base64url");

type Row = Record<string, any>;

export type LoginForm = {
  client_id?: string; redirect_uri?: string; state?: string; code_challenge?: string;
  scopes?: string; student_no?: string; password?: string;
};
export type LoginResult =
  | { kind: "redirect"; location: string }
  | { kind: "page"; status: number; html: string }
  | { kind: "bad_request"; message: string };

class SqliteClientsStore implements OAuthRegisteredClientsStore {
  constructor(private db: DatabaseSync) {}

  getClient(clientId: string): OAuthClientInformationFull | undefined {
    const r = this.db.prepare("SELECT data FROM oauth_clients WHERE client_id = ?").get(clientId) as Row | undefined;
    return r ? (JSON.parse(r.data) as OAuthClientInformationFull) : undefined;
  }

  registerClient(
    client: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at"> & Partial<OAuthClientInformationFull>,
  ): OAuthClientInformationFull {
    const full: OAuthClientInformationFull = {
      ...client,
      client_id: client.client_id ?? randomUUID(),
      client_id_issued_at: client.client_id_issued_at ?? nowS(),
    };
    this.db.prepare("INSERT INTO oauth_clients (client_id, data) VALUES (?, ?)").run(full.client_id, JSON.stringify(full));
    return full;
  }
}

export class PaumcpOAuthProvider implements OAuthServerProvider {
  readonly clientsStore: SqliteClientsStore;
  private ds: SqliteDataSource;

  constructor(private db: DatabaseSync) {
    this.clientsStore = new SqliteClientsStore(db);
    this.ds = new SqliteDataSource(db);
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    res.type("html").send(renderLoginPage({
      clientName: client.client_name ?? client.client_id,
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      state: params.state,
      codeChallenge: params.codeChallenge,
      scopes: params.scopes,
    }));
  }

  /** Handles the sign-in form. Re-validates client and redirect_uri before issuing a code. */
  async login(form: LoginForm): Promise<LoginResult> {
    const clientId = form.client_id ?? "";
    const redirectUri = form.redirect_uri ?? "";
    const client = clientId ? this.clientsStore.getClient(clientId) : undefined;
    if (!client) return { kind: "bad_request", message: "Unknown client." };
    if (!redirectUri || !client.redirect_uris.some((u) => redirectUriMatches(redirectUri, u))) {
      return { kind: "bad_request", message: "Unregistered redirect_uri." };
    }
    if (!form.code_challenge) return { kind: "bad_request", message: "Missing code_challenge." };

    const student = form.student_no ? this.ds.findStudentByNo(form.student_no.trim()) : undefined;
    const ok = student !== undefined && (await verifyPassword(form.password ?? "", student.passwordHash));
    if (!student || !ok) {
      return {
        kind: "page", status: 401,
        html: renderLoginPage({
          clientName: client.client_name ?? client.client_id,
          clientId, redirectUri, state: form.state, codeChallenge: form.code_challenge,
          scopes: form.scopes ? form.scopes.split(" ").filter(Boolean) : [],
          error: LOGIN_ERROR,
        }),
      };
    }

    const code = newToken();
    this.db.prepare(
      `INSERT INTO oauth_codes (code, client_id, student_id, code_challenge, redirect_uri, expires_at)
       VALUES (?,?,?,?,?,?)`,
    ).run(code, clientId, student.id, form.code_challenge, redirectUri, nowS() + CODE_TTL_S);
    const target = new URL(redirectUri);
    target.searchParams.set("code", code);
    if (form.state) target.searchParams.set("state", form.state);
    return { kind: "redirect", location: target.href };
  }

  private liveCode(client: OAuthClientInformationFull, code: string): Row {
    const r = this.db.prepare("SELECT * FROM oauth_codes WHERE code = ?").get(code) as Row | undefined;
    if (!r || r.client_id !== client.client_id || r.expires_at < nowS()) {
      throw new InvalidGrantError("Invalid or expired authorization code");
    }
    return r;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    return this.liveCode(client, code).code_challenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string,
  ): Promise<OAuthTokens> {
    const r = this.liveCode(client, code);
    // Single use: delete first; if another request already consumed it, changes is 0.
    const del = this.db.prepare("DELETE FROM oauth_codes WHERE code = ?").run(code);
    if (Number(del.changes) !== 1) throw new InvalidGrantError("Invalid or expired authorization code");
    if (redirectUri !== undefined && redirectUri !== r.redirect_uri) {
      throw new InvalidGrantError("redirect_uri does not match the authorization request");
    }
    return this.issueTokens(client.client_id, r.student_id);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string): Promise<OAuthTokens> {
    const r = this.db.prepare("SELECT * FROM oauth_tokens WHERE token = ? AND kind = 'refresh'").get(refreshToken) as
      | Row | undefined;
    if (!r || r.client_id !== client.client_id || r.expires_at < nowS()) {
      throw new InvalidGrantError("Invalid or expired refresh token");
    }
    const del = this.db.prepare("DELETE FROM oauth_tokens WHERE token = ?").run(refreshToken);
    if (Number(del.changes) !== 1) throw new InvalidGrantError("Invalid or expired refresh token");
    return this.issueTokens(client.client_id, r.student_id);
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const r = this.db.prepare("SELECT * FROM oauth_tokens WHERE token = ? AND kind = 'access'").get(token) as
      | Row | undefined;
    if (!r || r.expires_at < nowS()) throw new InvalidTokenError("Invalid or expired access token");
    return {
      token, clientId: r.client_id, scopes: [], expiresAt: r.expires_at,
      extra: { studentId: r.student_id },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    this.db.prepare("DELETE FROM oauth_tokens WHERE token = ? AND client_id = ?").run(request.token, client.client_id);
  }

  private issueTokens(clientId: string, studentId: number): OAuthTokens {
    const access = newToken();
    const refresh = newToken();
    const now = nowS();
    const ins = this.db.prepare(
      "INSERT INTO oauth_tokens (token, kind, client_id, student_id, expires_at) VALUES (?,?,?,?,?)");
    ins.run(access, "access", clientId, studentId, now + ACCESS_TTL_S);
    ins.run(refresh, "refresh", clientId, studentId, now + REFRESH_TTL_S);
    return { access_token: access, token_type: "bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh };
  }
}
