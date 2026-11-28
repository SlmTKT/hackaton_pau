import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { parseInstant } from "./time.js";

export const DAY = 24 * 60 * 60 * 1000;
export const readOnly = { readOnlyHint: true };

export const fail = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });
export const ok = (text: string, structuredContent: Record<string, unknown>): CallToolResult => ({
  content: [{ type: "text", text }],
  structuredContent,
});
export const num = (n: number) => String(Math.round(n * 10) / 10);

/** Wraps a handler: resolves the signed-in student from the token, never from arguments. */
export const withStudent =
  <A>(fn: (studentId: number, args: A) => CallToolResult) =>
  (args: A, extra: { authInfo?: { extra?: Record<string, unknown> } }): CallToolResult => {
    const id = extra.authInfo?.extra?.studentId;
    if (typeof id !== "number") return fail("Not signed in.");
    return fn(id, args);
  };

/**
 * Resolves an optional from/to pair. Missing `from` → defaultFrom; missing `to` → from + defaultDays.
 * Returns an error message for unreadable or reversed values.
 */
export function readWindow(
  args: { from?: string; to?: string }, defaultFrom: Date, defaultDays: number,
): { from: Date; to: Date } | { error: string } {
  let from = defaultFrom;
  if (args.from !== undefined) {
    const p = parseInstant(args.from, "start");
    if (!p) return { error: `Could not read 'from': '${args.from}'. Use an ISO date or datetime.` };
    from = p;
  }
  let to = new Date(from.getTime() + defaultDays * DAY);
  if (args.to !== undefined) {
    const p = parseInstant(args.to, "end");
    if (!p) return { error: `Could not read 'to': '${args.to}'. Use an ISO date or datetime.` };
    to = p;
  }
  if (to.getTime() < from.getTime()) return { error: "'to' must be after 'from'." };
  return { from, to };
}
