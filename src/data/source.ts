import type { Student, Course, SessionRecord, GradeItem, Deadline } from "./types.js";

/** Every method returns rows only for courses the student is enrolled in. */
export interface CampusDataSource {
  getStudent(id: number): Student | undefined;
  findStudentByNo(no: string): (Student & { passwordHash: string }) | undefined;
  listCourses(studentId: number): Course[];
  listSessions(studentId: number, courseId: number): SessionRecord[];
  listGradeItems(studentId: number, courseId: number): GradeItem[];
  listDeadlines(
    studentId: number, fromIso: string, toIso: string, courseId?: number, kind?: string,
  ): Deadline[];
}
