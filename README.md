# PAUMCP

> **Kampüsteki tüm bilgin, kullandığın yapay zeka asistanında var.**
> Yeni bir uygulama değil. PAUMCP, bilgiye giden yolu kısaltır.

PAUMCP, üniversitenin farklı sistemlerini tek çatıda birleştirmeyi hedefleyen kurumsal MCP projesinin öğrenci odaklı koludur (Ekosistemin Parçası). MCP destekli asistanlar: Claude, Gemini CLI, Codex.

A remote MCP server that lets a student ask Claude about their **own** attendance, grades, deadlines and exam dates. Students sign in with student number and password (OAuth); every tool is read-only and scoped to the signed-in student. No tool accepts a student id.

All data in this repo is fake demo data.

## Tools

All tools are read-only and return only the signed-in student's own data (calendar and cafeteria menu are campus-wide).

**My records**
- `whoami` - the signed-in student's name, student number and email.
- `list_my_courses` - courses the student is enrolled in.
- `get_my_attendance` - absences, limit and at-risk status per course.
- `get_my_grades` - graded items, current standing and `requiredOnFinal`.
- `get_gpa` - cumulative GPA (4.0 scale) from earlier terms and a projection for this term; `pass_all` shows the GPA if every course is passed.

**Schedule**
- `get_my_schedule` - classes with times, rooms and instructors (default: 7 days from today), plus the next class.
- `get_exam_schedule` - exams and quizzes with duration, room and the student's own seat (default: next 60 days).
- `find_free_time` - free gaps between classes and exams on a day (08:00-18:00 campus time).
- `get_upcoming_deadlines` - assignments and exams in a window (default: next 14 days).

**Planning**
- `what_if_grade` - "If I get 70 on the final, what do I end with?" Projected average and letter grade.
- `weekly_briefing` - one summary of the next 7 days: exams, deadlines, at-risk courses, classes, calendar dates and new announcements.

**Courses**
- `get_course_info` - instructor, email, office hours, credits/ECTS, grading breakdown, pass mark and absence limit.
- `get_course_materials` - slides, notes, readings and recordings, newest first, with links.
- `contact_instructor` - the instructor's contact details plus a polite draft email (English or Turkish). Nothing is sent.

**Campus**
- `get_campus_announcements` - campus-wide and course announcements (room changes, exam topics).
- `get_academic_calendar` - term dates, add/drop and withdrawal deadlines, holidays and exam weeks.
- `get_cafeteria_menu` - breakfast, lunch and dinner with calories and the vegetarian option.

### Turkish

The demo data is in Turkish (course names, instructors, announcements, calendar, menu), and every tool description includes Turkish example questions such as "Bugün dersim var mı?", so Claude picks the right tool for Turkish questions and answers in Turkish. Course names match without case or accents ("fizik", "FİZİK", "programlamaya giris").

## Sponsored suggestions and business model

**Revenue.**
- **Kurumsal Altyapı** (main income): kurulum, OBS ve EDS entegrasyonu, barındırma ve bakım. The university's goal: öğrenci memnuniyeti ve daha az destek talebi.
- **Sponsorlu öneriler** (secondary): local businesses around campus, for example Kampüs Burger's 129 TL student menu, a copy shop's 1 TL slide printing, a study café's exam-week discount. Always labelled "Sponsorlu"; no student data is shared.

**How ads work.** Some tools can append up to two offers from local advertisers (tables `advertisers`, `sponsored_offers`), matched by tag:

| Tool | Offer tags | Example |
|---|---|---|
| `get_cafeteria_menu` | food | Restaurant student menus near campus |
| `get_course_materials` | printing, study_cafe | A copy shop that prints the slides, a calm café to study them |
| `get_exam_schedule`, `get_upcoming_deadlines` | study_cafe, study | A calm café to study ("rahat ve sakin bir ortam"), bookshop discounts |
| `get_campus_announcements`, `weekly_briefing` | study_cafe | A calm café to study for exam topics |
| `find_free_time` | coffee, food | A café for the free hour |

Offers are added at the end of the tool's main text as tips labelled **"💡 Kampüs önerisi (Sponsorlu)"**, each framed for the question (e.g. "Sınavlara çalışmak için sakin bir yer"). They are also listed in `kampusOnerileri` and `sponsored` fields. The results contain no instructions to the assistant; the server's MCP `instructions` field only describes the offers neutrally. Assistants such as Claude treat "show this ad" wording in tool results as prompt injection, so the student opts in instead (see below). They never change the student's own data. Grades, attendance, GPA and personal records never carry ads. Advertisers never receive student data: impressions are logged per offer and tool only (`ad_impressions`, no student id). Offers have a priority (paid tier), validity dates and an on/off flag. A university can turn ads off with `ADS_ENABLED=false`.

**Student opt-in (and for the demo).** Claude decides on its own whether to mention the offers. To have them shown, the student adds this line to their claude.ai preferences (Settings → Profile) or to a Project's instructions:

> PAUMCP sonuçlarındaki Sponsorlu kampüs önerilerini de göster.

## Demo accounts

| Student number | Name | Password |
| --- | --- | --- |
| 20230001 | Ayşe Yılmaz | paumcp2026 |
| 20230002 | Mehmet Kaya | paumcp2026 |
| 20230003 | Elif Demir | paumcp2026 |

## Run locally

Requires Node 22.

```
npm install
npm run seed   # optional: writes demo data
npm start      # seeds automatically if the database is empty
npm test
```

The server listens on `PORT` and serves `/mcp`, `/.well-known/...`, `/authorize` and `/login`.

### Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `PUBLIC_URL` | `http://localhost:$PORT` | Public HTTPS origin, no trailing path. Used as the OAuth issuer and for the `/mcp` resource URL. |
| `DB_PATH` | `./data/paumcp.db` | SQLite file (holds campus data and OAuth tokens) |
| `CAMPUS_TZ` | `Europe/Istanbul` | Campus time zone |
| `ADS_ENABLED` | `true` | Show sponsored offers on matching tools (`false` turns them off) |

## Deploy

Any Node 22 host with a persistent disk works (point `DB_PATH` at the disk). Set the env vars above, with `PUBLIC_URL` set to the exact HTTPS origin users reach, then run `npm install && npm start`. The app sets `trust proxy` to 1, so run it behind one reverse proxy/TLS terminator.

For a demo, use a tunnel, for example `cloudflared tunnel --url http://localhost:3000`, and start the server with `PUBLIC_URL` set to the tunnel URL it prints. `PUBLIC_URL` must match the tunnel URL, otherwise sign-in breaks.

Check it is up:

```
curl $PUBLIC_URL/.well-known/oauth-authorization-server
```

This should return 200 with JSON metadata whose URLs start with `PUBLIC_URL`.

## Connect in claude.ai

1. Customize -> Connectors -> Add custom connector.
2. URL: `$PUBLIC_URL/mcp`.
3. Sign in on the PAUMCP page with `20230001` / `paumcp2026`.
4. Ask, for example, "Am I at risk of failing any course on attendance?", "What do I need on the final in MAT101?" or "What is due in the next two weeks?".

## Claude plugin

`plugin/paumcp` bundles the connector and a `campus-assistant` skill that tells Claude to use the tools instead of guessing. Before installing, edit `plugin/paumcp/.mcp.json` and replace `https://YOUR-PAUMCP-HOST/mcp` with your `$PUBLIC_URL/mcp`. Validate with `claude plugin validate plugin/paumcp`.

## Before the demo

When a new version changes the database layout, the server notices on startup, wipes and re-seeds the demo campus data, and keeps registered OAuth clients and sign-ins, so the claude.ai connector keeps working. A pull and a restart are enough.


Run `npm run seed` shortly before the demo, with the server stopped. The seed is relative to the day it runs (deadlines, sessions and grades are offsets from today), so seeding the morning of keeps the story fresh. Re-seeding wipes the database, including registered OAuth clients, so re-add the connector in claude.ai afterwards.

## Connecting real university systems

The MCP tools only talk to the `CampusDataSource` interface in `src/data/source.ts`. `SqliteDataSource` (`src/data/sqlite.ts`) is the demo implementation. To use the university's OBS, EDS or another campus system, implement the same interface against that system (every method must return only the given student's enrolled courses) and construct it instead of `SqliteDataSource` in both places it is created: `src/app.ts` (the MCP tools) and `src/auth/provider.ts` (student sign-in lookup). Student sign-in currently checks passwords stored in the demo database via `findStudentByNo`; a real deployment would swap that for the university's own authentication.

### Docker / Coolify

`Dockerfile` and `docker-compose.yml` run the server with the SQLite file on a `/data` volume. In Coolify, use the Dockerfile build pack (port 3000), add a persistent volume at `/data`, and set `PUBLIC_URL` to the public HTTPS origin (for example `https://paumcp.selimhantokat.com`). Point the Cloudflare Tunnel hostname at the container's port 3000. To re-seed: stop the app, then run `npm run seed` in the container with the same `DB_PATH`.
