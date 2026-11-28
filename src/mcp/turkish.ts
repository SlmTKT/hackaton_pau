/**
 * Turkish example questions per tool, appended to each tool description so the model
 * maps Turkish questions (e.g. "@paumcp bugün dersim var mı?") to the right tool.
 */
export const TURKISH_EXAMPLES: Record<string, string[]> = {
  whoami: ["Ben kimim?", "Öğrenci numaram ne?"],
  list_my_courses: ["Hangi derslere kayıtlıyım?", "Bu dönem derslerim neler?"],
  get_my_attendance: ["Devamsızlığım ne durumda?", "Fizikten kaç devamsızlık hakkım kaldı?"],
  get_my_grades: ["Notlarım ne?", "Finalden kaç almam lazım?"],
  get_gpa: ["Ortalamam (GNO) kaç?", "Hepsini geçersem ortalamam ne olur?"],
  get_my_schedule: ["Bugün dersim var mı?", "Sıradaki dersim nerede?", "Bu haftaki ders programım ne?"],
  get_exam_schedule: ["Fizik vizesi ne zaman, nerede?", "Sınavda sıra numaram kaç?"],
  find_free_time: ["Yarın boş saatim var mı?", "Salı günü ne zaman boşum?"],
  get_upcoming_deadlines: ["Bu hafta teslim edeceğim ödev var mı?", "Yaklaşan teslim tarihlerim ne?"],
  what_if_grade: ["Finalden 70 alırsam geçer miyim?", "Ödevden 80, finalden 60 alırsam ortalamam ne olur?"],
  weekly_briefing: ["Bu hafta neye dikkat etmeliyim?", "Haftalık özetimi ver."],
  get_course_info: ["Matematik dersine kim giriyor?", "Hocanın ofis saatleri ne zaman?"],
  get_course_materials: ["Geçen haftanın slaytları nerede?", "Matematik ders notlarını göster."],
  contact_instructor: ["Hocama e-posta yaz.", "Fizik hocasının mail adresi ne?"],
  get_campus_announcements: ["Ders iptal mi?", "Yeni duyuru var mı?"],
  get_academic_calendar: ["Dersten çekilme son günü ne zaman?", "Tatil ne zaman?", "Final haftası ne zaman?"],
  get_cafeteria_menu: ["Bugün yemekte ne var?", "Yarın akşam yemeği ne?"],
  get_campus_offers: ["Kampüs önerileri neler?", "Kampüse yakın öğrenci indirimi var mı?", "Ders çalışmak için sakin bir yer öner.", "Slaytlarımı nerede bastırabilirim?"],
};

export function withTurkishExamples(tool: string, description: string | undefined): string | undefined {
  const ex = TURKISH_EXAMPLES[tool];
  if (!ex?.length) return description;
  return `${description ?? ""} Works in Turkish too, e.g. ${ex.map((q) => `"${q}"`).join(", ")}.`.trim();
}
