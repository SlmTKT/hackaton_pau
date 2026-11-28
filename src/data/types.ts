export interface Student { id: number; name: string; studentNo: string; email: string }
export interface Course {
  id: number; code: string; name: string; term: string; absenceLimit: number; passMark: number;
}
export interface SessionRecord {
  sessionId: number;
  startsAt: string;
  status: "attended" | "partial" | "missed" | null;
}
export interface GradeItem {
  id: number; title: string; kind: string; weight: number; maxScore: number;
  isFinal: boolean; score: number | null;
}
export interface Deadline {
  id: number; courseCode: string; courseName: string; title: string;
  kind: "assignment" | "project" | "exam" | "quiz";
  dueAt: string; location: string | null; notes: string | null;
}
export interface ExamEntry extends Deadline {
  durationMinutes: number | null; seat: string | null;
}
export interface Material {
  id: number; courseCode: string; title: string;
  kind: "slides" | "notes" | "reading" | "video" | "assignment";
  url: string; week: number | null; publishedAt: string;
}
export type Letter = "AA" | "BA" | "BB" | "CB" | "CC" | "DC" | "DD" | "FD" | "FF";
export interface CompletedCourse { code: string; name: string; credits: number; term: string; letter: Letter }
export interface Instructor {
  name: string; title: string; email: string; office: string | null; officeHours: string | null;
}
export interface CourseDetails extends Course {
  credits: number; ects: number; description: string | null; instructor: Instructor | null;
}
export interface ScheduleEntry {
  courseCode: string; courseName: string; startsAt: string; endsAt: string;
  room: string | null; instructorName: string | null;
}
export interface CalendarEvent {
  id: number; title: string;
  kind: "term" | "registration" | "holiday" | "exam_week" | "event";
  startsOn: string; endsOn: string; notes: string | null;
}
export interface Announcement {
  id: number; courseCode: string | null; title: string; body: string; author: string; publishedAt: string;
}
export interface MenuEntry {
  date: string; meal: "breakfast" | "lunch" | "dinner"; items: string[];
  calories: number | null; vegetarianOption: string | null;
}
/** A paid offer from a local business. Contains no student data. */
export interface SponsoredOffer {
  id: number; advertiser: string; category: string; address: string; distanceM: number | null;
  phone: string | null; title: string; details: string; validUntil: string;
}
