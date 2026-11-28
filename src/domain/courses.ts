import type { Course } from "../data/types.js";

export function resolveCourse(courses: Course[], query?: string): Course[] | { error: string } {
  if (query === undefined || query.trim() === "") return courses;
  const q = query.trim().toLowerCase();
  const byCode = courses.filter((c) => c.code.toLowerCase() === q);
  if (byCode.length) return byCode;
  const byName = courses.filter((c) => c.name.toLowerCase().includes(q));
  if (byName.length) return byName;
  return { error: `You are not enrolled in a course matching '${query}'.` };
}
