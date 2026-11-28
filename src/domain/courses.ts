import type { Course } from "../data/types.js";

/** Case- and accent-insensitive form for Turkish input: "İngilizce", "ingilizce" and "Ingilizce" all match. */
export function foldTr(s: string): string {
  return s.trim().toLocaleLowerCase("tr").replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function resolveCourse(courses: Course[], query?: string): Course[] | { error: string } {
  if (query === undefined || query.trim() === "") return courses;
  const q = foldTr(query);
  const byCode = courses.filter((c) => foldTr(c.code) === q);
  if (byCode.length) return byCode;
  const byName = courses.filter((c) => foldTr(c.name).includes(q));
  if (byName.length) return byName;
  return { error: `You are not enrolled in a course matching '${query}'.` };
}
