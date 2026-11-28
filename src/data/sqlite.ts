import type { DatabaseSync } from "node:sqlite";
import type { CampusDataSource } from "./source.js";
import type { Student, Course, SessionRecord, GradeItem, Deadline } from "./types.js";

type Row = Record<string, any>;

const toStudent = (r: Row): Student => ({
  id: r.id, name: r.name, studentNo: r.student_no, email: r.email,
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
    ).map((r) => ({
      id: r.id, code: r.code, name: r.name, term: r.term,
      absenceLimit: r.absence_limit, passMark: r.pass_mark,
    }));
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
}
