# PAUMCP — Student Campus MCP Design

Date: 2026-11-28
Status: approved by Selimhan (2026-11-28)
Project name: **PAUMCP**
Team: Selimhan and a friend (hackathon, topic "AI for campus")

## 1. Intent and why

Students today have no single place to ask "How many classes have I missed?",
"What is my grade in Physics?" or "What's due this week?". qrXedu
(qrxedu.com), a classroom platform Selimhan already built a **teacher** MCP for
with their teacher, deliberately exposes nothing student-specific through MCP, and
its student app does not document grades, attendance history or deadlines for
students at all.

We are building the **student counterpart**: a remote MCP server a student
connects to their AI assistant (Claude, ChatGPT, Gemini). After signing in, the
student can ask natural-language questions about **their own** attendance,
grades, assignment deadlines and exam dates. It follows the same pattern as the
qrXedu teacher MCP (remote HTTP MCP, OAuth sign-in, own-data-only, safe by
design), but is a standalone project named **PAUMCP** with its own demo backend so it can be
built and demoed at the hackathon without depending on qrXedu.

Success = at the hackathon demo, a judge watches a student connect the MCP to
Claude, sign in, and get correct, useful answers to questions like:
- "Am I at risk of failing attendance in any course?"
- "What's my current average in Calculus and what do I need on the final?"
- "What deadlines and exams do I have in the next two weeks?"

## 2. Goals, non-goals, anti-goals

**Goals (must have)**
- Student can see their own **attendance records** per course (sessions
  attended / partial / missed, absence limit, how close they are to it).
- Student can see their own **grades** per course (each graded item, weight,
  current weighted average).
- Student can see **upcoming deadlines** for assignments/works and **exam dates**
  across all their courses, filterable by date range and course.
- Remote MCP over HTTP with OAuth sign-in, connectable as a custom connector in
  Claude (and, by protocol, ChatGPT/Gemini).
- Packaged as a **Claude plugin** so it can be installed in one step.
- Seeded demo data that tells a believable story (a few students, ~4 courses,
  one student close to the absence limit, one upcoming exam crunch).

**Non-goals (this hackathon)**
- No writing/changing data from the MCP: no submitting work, no excusing
  absences, no grade disputes. Everything is read-only.
- No teacher-side features (that already exists in qrXedu).
- No real qrXedu or university-system integration yet. The data access layer is
  an interface so it can be added later.
- No mobile app or full web UI beyond what sign-in needs (plus a minimal admin
  seeding script).

**Anti-goals (would be a failure even if it works)**
- A student can ever see **another student's** data (attendance, grades, names
  tied to grades). Scoping by the signed-in student is non-negotiable and is
  enforced server-side, never by trusting a tool argument.
- Exposing phone numbers or emails of anyone other than the signed-in student.
- The AI inventing numbers: tools return computed, exact figures (averages,
  remaining absences) so the model doesn't have to do the arithmetic.

## 3. Constraints

- **Hard time limit: 4 hours**, two builders. Selimhan wants it "as close to
  real as possible, but fast": real OAuth and real own-data scoping, fake data.
  Keep the moving parts few.
- Claude custom connectors require a public HTTPS URL and MCP's OAuth flow
  (authorization server metadata + dynamic client registration), like qrXedu's
  "register automatically" behaviour.
- Repo: github.com/SlmTKT/hackaton_pau (empty at start).

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | **Standalone campus MCP with its own demo backend** (DB + auth + MCP in this repo; data behind a swappable interface) | Fully demo-able, no outside dependency; data is fake until an adapter is written | **Chosen by Selimhan** |
| B | Student endpoint inside qrXedu | Real data and users; needs qrXedu codebase access and teacher sign-off, and grades/deadlines don't exist there yet | Rejected for now |
| C | Standalone MCP calling qrXedu's API as a student | No public qrXedu API is documented, and the needed data isn't exposed | Ruled out |

## 5. Design (decided parts)

### 5.1 Stack (Claude's call, stated to Selimhan)
- **TypeScript on Node.js**, official `@modelcontextprotocol/sdk`, Streamable
  HTTP transport, single server process.
- **SQLite** for the demo database (one file, seeded by a script).
- OAuth 2.1 authorization server built into the same process (SDK auth helpers
  where available), with dynamic client registration and PKCE.

### 5.2 Components
1. **Data layer** — a `CampusDataSource` interface with methods like
   `getStudent(id)`, `listCourses(studentId)`, `getAttendance(studentId, courseId?)`,
   `getGrades(studentId, courseId?)`, `listDeadlines(studentId, from, to, courseId?, type?)`.
   Implementation for this hackathon: `SqliteDataSource`. A future
   `QrxeduDataSource` or university-system adapter implements the same interface.
2. **Auth** — OAuth endpoints (`/.well-known/oauth-authorization-server`,
   `/.well-known/oauth-protected-resource`, `/register`, `/authorize`, `/token`).
   **Sign-in (Selimhan's choice): student number + password.** Each seeded
   student has their own password, stored hashed (bcrypt or scrypt). The
   `/authorize` page is a simple sign-in + consent screen ("Allow" button,
   mirroring qrXedu's "İzin ver"). Access tokens map to exactly one `studentId`.
3. **MCP server** at `/mcp` — every tool resolves the student from the access
   token. No tool accepts a student id.
4. **Claude plugin** (named `paumcp`) — a plugin folder in the repo whose `.mcp.json` points at
   the deployed `/mcp` URL, with a short README and an optional skill that tells
   Claude how to answer study-planning questions with these tools.
5. **Seed script** — creates demo students, courses, sessions, attendance,
   graded items and deadlines relative to "today" so the demo always has
   upcoming items.

### 5.3 Data model (minimum)
- `students(id, name, student_no, email, password_hash)`
- `courses(id, code, name, term, absence_limit, pass_mark)` — absence_limit = max
  missed sessions allowed; pass_mark = weighted average needed to pass (default 50/100)
- `enrollments(student_id, course_id)`
- `class_sessions(id, course_id, starts_at)`
- `attendance(session_id, student_id, status)` — status ∈ attended / partial /
  missed (matches qrXedu's Katıldı / Kısmi katılım / Katılmadı)
- `grade_items(id, course_id, title, kind, weight, max_score, is_final, graded_at?)` —
  kind ∈ exam / quiz / assignment / project; is_final marks the final exam
- `grades(grade_item_id, student_id, score)`
- `deadlines(id, course_id, title, kind, due_at, location?, notes?)` —
  kind ∈ assignment / project / exam / quiz

### 5.4 MCP tools (all read-only, own data only)
| Tool | Input | Returns |
|---|---|---|
| `whoami` | — | Signed-in student's name, student no, enrolled course count |
| `list_my_courses` | — | Courses with code, name, term |
| `get_my_attendance` | `course?` (code or id) | Per course: total sessions so far, attended, partial, missed, absence limit, remaining allowed absences, `at_risk` flag; optional per-session list |
| `get_my_grades` | `course?`, `target?` (default = course pass_mark) | Per course: graded items (title, kind, weight, score/max), current weighted average over graded items, weight still ungraded, and `required_on_final`: the score needed on the final (assuming other ungraded items score the same as the current average) to reach the target, or a note that it is already reached / out of reach |
| `get_upcoming_deadlines` | `from?` (default now), `to?` (default +14 days), `course?`, `kind?` | Assignment/project deadlines and exam/quiz dates sorted by date, with course, time, location |

Notes:
- `at_risk` = remaining allowed absences ≤ 1 (my call; adjustable constant).
- How a "partial" counts toward the limit: my call, counts as 0.5 missed;
  constant in one place.
- `required_on_final` and `pass_mark`: my call, so the server does the arithmetic
  for "what do I need on the final?" instead of the model.
- Tool outputs include both a short text summary and structured content.
- Dates returned in ISO 8601 with the campus time zone (default
  `Europe/Istanbul`, configurable).

### 5.5 Clients (my call)
- **Must-have:** claude.ai custom connector (the flow judges will see, same as
  qrXedu's). The server needs a stable public HTTPS URL, and dynamic client
  registration must accept Claude's hosted OAuth callback.
- **Also supported:** the `paumcp` Claude plugin, whose `.mcp.json` points at
  the same public URL; registration also accepts localhost redirect URIs so
  Claude Code works. ChatGPT/Gemini should work by protocol but are not tested.

### 5.6 Demo flow
1. Deploy server (public HTTPS). 2. In Claude: add custom connector (or install
the plugin), URL `https://<host>/mcp`. 3. Sign in as a demo student and click
Allow. 4. Ask the three success questions from §1.

## 6. Build order for the 4-hour limit (my call)
Build in this order so there is a working demo as early as possible:
1. Data layer + seed script + the five tools, tested locally without auth (~1.5 h).
2. OAuth (metadata, registration, sign-in/consent, token) and token-scoped tools (~1.5 h).
3. Deploy to a public URL and connect from claude.ai; run the three demo questions (~0.5 h).
4. `paumcp` plugin folder + README (~0.5 h).
If time runs short, cut from the end: the plugin first, then the per-session
attendance list. Never cut own-data scoping.

## 7. Left to the builder
- Exact folder layout, test framework, lint setup.
- Hosting choice for the public URL (any Node host or a tunnel for the demo).
- Visual design of the sign-in/consent page (keep it simple).
- Seed data content (names, courses), within the story in §2.
- Whether to use SDK-provided OAuth helpers or a small hand-rolled server, as
  long as the endpoints in §5.2 work with Claude's connector flow.
