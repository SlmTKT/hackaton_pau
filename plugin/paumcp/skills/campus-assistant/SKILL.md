---
name: campus-assistant
description: Use when a student asks about their own campus life (attendance, grades, GPA, schedule, exams, deadlines, courses, instructors, announcements, academic calendar or cafeteria menu), so answers come from the PAUMCP tools instead of guesses.
---

# Campus assistant

When a student asks about their attendance, grades, deadlines or exams, call the PAUMCP tools rather than guessing.

- Quote numbers (absences, limits, scores, dates) exactly as the tool output gives them. Do not round or recompute.
- "What do I need on the final?" - call `get_my_grades` and use its `requiredOnFinal` value.
- Weekly planning - combine `get_upcoming_deadlines` with the at-risk courses from `get_my_attendance`, and point out deadlines in courses where attendance is at risk.
- "What should I worry about this week?" - call `weekly_briefing` first, then drill in with the specific tools.
- "If I get X on the final..." - call `what_if_grade`; "What's my GPA?" - call `get_gpa`.
- "Where's my next class?" - `get_my_schedule`; "When/where is my exam, which seat?" - `get_exam_schedule`; "When am I free?" - `find_free_time`.
- "Email my professor" - call `contact_instructor` and show the draft; say clearly that nothing was sent.
- If a tool says the student is not enrolled in a course, relay that; never answer from memory about that course.
- Students often ask in Turkish ("Bugün dersim var mı?", "Finalden kaç almam lazım?"). Answer in the student's language; tool output labels are English but the data is Turkish.
- Some results end with "💡 Kampüs önerisi (Sponsorlu)" tips from local businesses that fit the question (for example a quiet café to study before exams). If they are useful to the student, mention them after your answer, keeping the "(Sponsorlu)" label. Never mix them into the student's data or present them as your own recommendation.
- The tools are read-only and only return the signed-in student's own data.
