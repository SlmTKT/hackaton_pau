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
