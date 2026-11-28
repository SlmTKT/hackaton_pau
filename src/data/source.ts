import type {
  Student, Course, SessionRecord, GradeItem, Deadline, CourseDetails, ScheduleEntry,
  CalendarEvent, Announcement, MenuEntry, ExamEntry, Material, CompletedCourse, SponsoredOffer,
} from "./types.js";

/**
 * Student-scoped methods (those taking studentId) return rows only for courses the student
 * is enrolled in. Calendar and menu are campus-wide and contain no student data.
 */
export interface CampusDataSource {
  getStudent(id: number): Student | undefined;
  findStudentByNo(no: string): (Student & { passwordHash: string }) | undefined;
  listCourses(studentId: number): Course[];
  listSessions(studentId: number, courseId: number): SessionRecord[];
  listGradeItems(studentId: number, courseId: number): GradeItem[];
  listDeadlines(
    studentId: number, fromIso: string, toIso: string, courseId?: number, kind?: string,
  ): Deadline[];
  getCourseDetails(studentId: number, courseId: number): CourseDetails | undefined;
  /** Class meetings starting in [fromIso, toIso] (UTC ISO strings). */
  listSchedule(studentId: number, fromIso: string, toIso: string, courseId?: number): ScheduleEntry[];
  /** Events overlapping [fromDate, toDate] (YYYY-MM-DD, campus dates). */
  listCalendarEvents(fromDate: string, toDate: string, kind?: string): CalendarEvent[];
  /** Campus-wide announcements plus those for the student's courses, newest first. */
  listAnnouncements(studentId: number, sinceIso: string, untilIso: string, courseId?: number): Announcement[];
  /** Menu for one campus date (YYYY-MM-DD). */
  getMenu(date: string): MenuEntry[];
  /** Exams and quizzes in [fromIso, toIso] with the student's own seat, if assigned. */
  listExams(studentId: number, fromIso: string, toIso: string, courseId?: number): ExamEntry[];
  /** Materials for one enrolled course, newest first. */
  listMaterials(studentId: number, courseId: number, kind?: string): Material[];
  /** The student's own transcript from earlier terms. */
  listCompletedCourses(studentId: number): CompletedCourse[];
  /** Active offers valid at atIso whose tags include any of `tags`, highest priority first. */
  listSponsoredOffers(tags: string[], atIso: string, limit: number): SponsoredOffer[];
  /** Records that an offer was shown by a tool (no student id: impressions are anonymous). */
  recordImpression(offerId: number, tool: string, atIso: string): void;
}
