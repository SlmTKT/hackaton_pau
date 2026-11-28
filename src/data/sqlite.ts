import type { DatabaseSync } from "node:sqlite";
import type { CampusDataSource } from "./source.js";
import type {
  Student, Course, SessionRecord, GradeItem, Deadline, CourseDetails, ScheduleEntry,
  CalendarEvent, Announcement, MenuEntry, ExamEntry, Material, CompletedCourse, SponsoredOffer,
} from "./types.js";

type Row = Record<string, any>;

const toStudent = (r: Row): Student => ({
  id: r.id, name: r.name, studentNo: r.student_no, email: r.email,
});

const toCourse = (r: Row): Course => ({
  id: r.id, code: r.code, name: r.name, term: r.term,
  absenceLimit: r.absence_limit, passMark: r.pass_mark,
});

export class SqliteDataSource implements CampusDataSource {
  constructor(private db: DatabaseSync) {}

  private all(sql: string, ...p: any[]): Row[] {
    return this.db.prepare(sql).all(...p) as Row[];
  }

  getStudent(id: number): Student | undefined {
    const r = this.db.prepare("SELECT * FROM students WHERE id = ?").get(id) as Row | undefined;
    return r && toStudent(r);
  }

  findStudentByNo(no: string): (Student & { passwordHash: string }) | undefined {
    const r = this.db.prepare("SELECT * FROM students WHERE student_no = ?").get(no) as Row | undefined;
    return r && { ...toStudent(r), passwordHash: r.password_hash };
  }

  listCourses(studentId: number): Course[] {
    return this.all(
      `SELECT c.* FROM courses c JOIN enrollments e ON e.course_id = c.id
       WHERE e.student_id = ? ORDER BY c.code`, studentId,
    ).map(toCourse);
  }

  listSessions(studentId: number, courseId: number): SessionRecord[] {
    return this.all(
      `SELECT s.id, s.starts_at, a.status FROM class_sessions s
       JOIN enrollments e ON e.course_id = s.course_id AND e.student_id = ?
       LEFT JOIN attendance a ON a.session_id = s.id AND a.student_id = e.student_id
       WHERE s.course_id = ? ORDER BY s.starts_at`, studentId, courseId,
    ).map((r) => ({ sessionId: r.id, startsAt: r.starts_at, status: r.status ?? null }));
  }

  listGradeItems(studentId: number, courseId: number): GradeItem[] {
    return this.all(
      `SELECT g.*, gr.score FROM grade_items g
       JOIN enrollments e ON e.course_id = g.course_id AND e.student_id = ?
       LEFT JOIN grades gr ON gr.grade_item_id = g.id AND gr.student_id = e.student_id
       WHERE g.course_id = ? ORDER BY g.id`, studentId, courseId,
    ).map((r) => ({
      id: r.id, title: r.title, kind: r.kind, weight: r.weight, maxScore: r.max_score,
      isFinal: r.is_final === 1, score: r.score ?? null,
    }));
  }

  listDeadlines(
    studentId: number, fromIso: string, toIso: string, courseId?: number, kind?: string,
  ): Deadline[] {
    const where = ["e.student_id = ?", "d.due_at >= ?", "d.due_at <= ?"];
    const params: any[] = [studentId, fromIso, toIso];
    if (courseId !== undefined) { where.push("d.course_id = ?"); params.push(courseId); }
    if (kind !== undefined) { where.push("d.kind = ?"); params.push(kind); }
    return this.all(
      `SELECT d.*, c.code AS course_code, c.name AS course_name FROM deadlines d
       JOIN courses c ON c.id = d.course_id
       JOIN enrollments e ON e.course_id = d.course_id
       WHERE ${where.join(" AND ")} ORDER BY d.due_at, d.id`, ...params,
    ).map((r) => ({
      id: r.id, courseCode: r.course_code, courseName: r.course_name, title: r.title,
      kind: r.kind, dueAt: r.due_at, location: r.location ?? null, notes: r.notes ?? null,
    }));
  }

  getCourseDetails(studentId: number, courseId: number): CourseDetails | undefined {
    const r = this.db.prepare(
      `SELECT c.*, i.name AS i_name, i.title AS i_title, i.email AS i_email,
              i.office AS i_office, i.office_hours AS i_hours
       FROM courses c JOIN enrollments e ON e.course_id = c.id AND e.student_id = ?
       LEFT JOIN instructors i ON i.id = c.instructor_id
       WHERE c.id = ?`,
    ).get(studentId, courseId) as Row | undefined;
    if (!r) return undefined;
    return {
      ...toCourse(r), credits: r.credits, ects: r.ects, description: r.description ?? null,
      instructor: r.i_name == null ? null : {
        name: r.i_name, title: r.i_title, email: r.i_email,
        office: r.i_office ?? null, officeHours: r.i_hours ?? null,
      },
    };
  }

  listSchedule(studentId: number, fromIso: string, toIso: string, courseId?: number): ScheduleEntry[] {
    const where = ["e.student_id = ?", "s.starts_at >= ?", "s.starts_at <= ?"];
    const params: any[] = [studentId, fromIso, toIso];
    if (courseId !== undefined) { where.push("s.course_id = ?"); params.push(courseId); }
    return this.all(
      `SELECT s.starts_at, s.ends_at, s.room, c.code, c.name, i.name AS i_name
       FROM class_sessions s
       JOIN enrollments e ON e.course_id = s.course_id
       JOIN courses c ON c.id = s.course_id
       LEFT JOIN instructors i ON i.id = c.instructor_id
       WHERE ${where.join(" AND ")} ORDER BY s.starts_at, c.code`, ...params,
    ).map((r) => ({
      courseCode: r.code, courseName: r.name, startsAt: r.starts_at, endsAt: r.ends_at,
      room: r.room ?? null, instructorName: r.i_name ?? null,
    }));
  }

  listCalendarEvents(fromDate: string, toDate: string, kind?: string): CalendarEvent[] {
    const where = ["ends_on >= ?", "starts_on <= ?"];
    const params: any[] = [fromDate, toDate];
    if (kind !== undefined) { where.push("kind = ?"); params.push(kind); }
    return this.all(
      `SELECT * FROM calendar_events WHERE ${where.join(" AND ")} ORDER BY starts_on, id`, ...params,
    ).map((r) => ({
      id: r.id, title: r.title, kind: r.kind, startsOn: r.starts_on, endsOn: r.ends_on, notes: r.notes ?? null,
    }));
  }

  listAnnouncements(studentId: number, sinceIso: string, untilIso: string, courseId?: number): Announcement[] {
    const where = [
      "a.published_at >= ?", "a.published_at <= ?",
      "(a.course_id IS NULL OR a.course_id IN (SELECT course_id FROM enrollments WHERE student_id = ?))",
    ];
    const params: any[] = [sinceIso, untilIso, studentId];
    if (courseId !== undefined) { where.push("a.course_id = ?"); params.push(courseId); }
    return this.all(
      `SELECT a.*, c.code FROM announcements a LEFT JOIN courses c ON c.id = a.course_id
       WHERE ${where.join(" AND ")} ORDER BY a.published_at DESC, a.id DESC`, ...params,
    ).map((r) => ({
      id: r.id, courseCode: r.code ?? null, title: r.title, body: r.body, author: r.author,
      publishedAt: r.published_at,
    }));
  }

  getMenu(date: string): MenuEntry[] {
    const order = { breakfast: 0, lunch: 1, dinner: 2 } as Record<string, number>;
    return this.all("SELECT * FROM cafeteria_menu WHERE date = ?", date)
      .map((r) => ({
        date: r.date, meal: r.meal, items: JSON.parse(r.items) as string[],
        calories: r.calories ?? null, vegetarianOption: r.vegetarian_option ?? null,
      }))
      .sort((a, b) => order[a.meal] - order[b.meal]);
  }

  listExams(studentId: number, fromIso: string, toIso: string, courseId?: number): ExamEntry[] {
    const where = ["e.student_id = ?", "d.kind IN ('exam','quiz')", "d.due_at >= ?", "d.due_at <= ?"];
    const params: any[] = [studentId, fromIso, toIso];
    if (courseId !== undefined) { where.push("d.course_id = ?"); params.push(courseId); }
    return this.all(
      `SELECT d.*, c.code AS course_code, c.name AS course_name, s.seat FROM deadlines d
       JOIN courses c ON c.id = d.course_id
       JOIN enrollments e ON e.course_id = d.course_id
       LEFT JOIN exam_seats s ON s.deadline_id = d.id AND s.student_id = e.student_id
       WHERE ${where.join(" AND ")} ORDER BY d.due_at, d.id`, ...params,
    ).map((r) => ({
      id: r.id, courseCode: r.course_code, courseName: r.course_name, title: r.title,
      kind: r.kind, dueAt: r.due_at, location: r.location ?? null, notes: r.notes ?? null,
      durationMinutes: r.duration_minutes ?? null, seat: r.seat ?? null,
    }));
  }

  listMaterials(studentId: number, courseId: number, kind?: string): Material[] {
    const where = ["e.student_id = ?", "m.course_id = ?"];
    const params: any[] = [studentId, courseId];
    if (kind !== undefined) { where.push("m.kind = ?"); params.push(kind); }
    return this.all(
      `SELECT m.*, c.code FROM course_materials m
       JOIN enrollments e ON e.course_id = m.course_id
       JOIN courses c ON c.id = m.course_id
       WHERE ${where.join(" AND ")} ORDER BY m.published_at DESC, m.id DESC`, ...params,
    ).map((r) => ({
      id: r.id, courseCode: r.code, title: r.title, kind: r.kind, url: r.url,
      week: r.week ?? null, publishedAt: r.published_at,
    }));
  }

  listCompletedCourses(studentId: number): CompletedCourse[] {
    return this.all(
      "SELECT * FROM completed_courses WHERE student_id = ? ORDER BY term, code", studentId,
    ).map((r) => ({ code: r.code, name: r.name, credits: r.credits, term: r.term, letter: r.letter }));
  }

  listSponsoredOffers(tags: string[], atIso: string, limit: number): SponsoredOffer[] {
    if (!tags.length || limit <= 0) return [];
    return this.all(
      `SELECT o.*, a.name AS a_name, a.category, a.address, a.distance_m, a.phone
       FROM sponsored_offers o JOIN advertisers a ON a.id = o.advertiser_id
       WHERE o.active = 1 AND o.valid_from <= ? AND o.valid_until >= ?
         AND EXISTS (SELECT 1 FROM json_each(o.tags) t WHERE t.value IN (${tags.map(() => "?").join(",")}))
       ORDER BY o.priority DESC, o.id LIMIT ?`, atIso, atIso, ...tags, limit,
    ).map((r) => ({
      id: r.id, advertiser: r.a_name, category: r.category, address: r.address,
      distanceM: r.distance_m ?? null, phone: r.phone ?? null, title: r.title, details: r.details,
      validUntil: r.valid_until,
    }));
  }

  recordImpression(offerId: number, tool: string, atIso: string): void {
    this.db.prepare("INSERT INTO ad_impressions (offer_id, tool, shown_at) VALUES (?,?,?)").run(offerId, tool, atIso);
  }
}
