export const LOGIN_ERROR = "Student number or password is incorrect.";

export type LoginPageParams = {
  clientName: string;
  clientId: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  scopes?: string[];
  error?: string;
};

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export function renderLoginPage(p: LoginPageParams): string {
  const e = escapeHtml;
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${e(value)}">`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PAUMCP — Sign in</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f5f5f4; color: #1c1917; margin: 0; padding: 16px; }
  main { max-width: 380px; margin: 48px auto; background: #fff; border-radius: 12px; padding: 24px; box-shadow: 0 1px 3px rgba(0,0,0,.1); }
  h1 { font-size: 1.3rem; margin: 0 0 12px; }
  p { line-height: 1.4; }
  label { display: block; margin-top: 12px; font-weight: 600; }
  input[type=text], input[type=password] { width: 100%; box-sizing: border-box; padding: 8px; margin-top: 4px; font-size: 1rem; border: 1px solid #a8a29e; border-radius: 6px; }
  button { margin-top: 20px; width: 100%; padding: 10px; font-size: 1rem; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px; cursor: pointer; }
  button small { display: block; opacity: .85; }
  .hint { color: #78716c; font-size: .85rem; margin: 16px 0 0; text-align: center; }
  .error { color: #b91c1c; font-weight: 600; }
</style>
</head>
<body>
<main>
<h1>PAUMCP — Sign in</h1>
<p>${e(p.clientName)} wants to read your attendance, grades and deadlines. It cannot change anything.</p>
${p.error ? `<p class="error" role="alert">${e(p.error)}</p>` : ""}
<form method="post" action="/login">
${hidden("client_id", p.clientId)}
${hidden("redirect_uri", p.redirectUri)}
${hidden("state", p.state ?? "")}
${hidden("code_challenge", p.codeChallenge)}
${hidden("scopes", (p.scopes ?? []).join(" "))}
<label for="student_no">Student number</label>
<input type="text" id="student_no" name="student_no" autocomplete="username" inputmode="numeric" required>
<label for="password">Password</label>
<input type="password" id="password" name="password" autocomplete="current-password" required>
<button type="submit">Allow<small>İzin ver</small></button>
</form>
<p class="hint">Demo accounts: 20230001 / paumcp2026</p>
</main>
</body>
</html>`;
}
