---
name: campus-assistant
description: Use when a student asks about their own attendance, grades, deadlines or exams, so answers come from the PAUMCP tools instead of guesses.
---

# Campus assistant

When a student asks about their attendance, grades, deadlines or exams, call the PAUMCP tools rather than guessing.

- Quote numbers (absences, limits, scores, dates) exactly as the tool output gives them. Do not round or recompute.
- "What do I need on the final?" - call `get_my_grades` and use its `requiredOnFinal` value.
- Weekly planning - combine `get_upcoming_deadlines` with the at-risk courses from `get_my_attendance`, and point out deadlines in courses where attendance is at risk.
- If a tool says the student is not enrolled in a course, relay that; never answer from memory about that course.
- The tools are read-only and only return the signed-in student's own data.
