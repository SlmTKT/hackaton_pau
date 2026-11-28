import type { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { openDb } from "./db.js";
import { hashPassword } from "../auth/password.js";
import { config } from "../config.js";
import { atLocalTime, toLocalText, weekday } from "../mcp/time.js";

const DAY = 24 * 60 * 60 * 1000;
const TERM = "2026-2027 Güz";
const PASSWORD = "paumcp2026";
type Status = "attended" | "partial" | "missed";

const STUDENTS = [
  { no: "20230001", name: "Ayşe Yılmaz", email: "ayse.yilmaz@paumcp.example" },
  { no: "20230002", name: "Mehmet Kaya", email: "mehmet.kaya@paumcp.example" },
  { no: "20230003", name: "Elif Demir", email: "elif.demir@paumcp.example" },
];
const INSTRUCTORS = [
  { key: "MAT", name: "Ahmet Öztürk", title: "Prof. Dr.", email: "ahmet.ozturk@paumcp.example", office: "Fen Fakültesi B-312", hours: "Salı 14:00-16:00" },
  { key: "FIZ", name: "Zeynep Arslan", title: "Doç. Dr.", email: "zeynep.arslan@paumcp.example", office: "Fen Fakültesi C-105", hours: "Çarşamba 10:00-12:00" },
  { key: "BIL", name: "Can Şahin", title: "Dr. Öğr. Üyesi", email: "can.sahin@paumcp.example", office: "Mühendislik Fakültesi A-410", hours: "Perşembe 13:00-15:00" },
  { key: "ENG", name: "Sarah Mitchell", title: "Öğr. Gör.", email: "sarah.mitchell@paumcp.example", office: "Yabancı Diller Y-021", hours: "Pazartesi 15:00-16:30" },
];
// wd: weekday the course meets (0 = Monday ... 4 = Friday); hour/len: local start and length.
const COURSES = [
  { code: "MAT101", name: "Matematik I", limit: 4, credits: 4, ects: 6, instructor: "MAT", wd: 1, hour: 10, len: 2, room: "Fen Fakültesi Amfi 1",
    description: "Tek değişkenli fonksiyonlarda limit, türev ve integral." },
  { code: "FIZ101", name: "Fizik I", limit: 4, credits: 4, ects: 6, instructor: "FIZ", wd: 2, hour: 13, len: 2, room: "Fen Fakültesi Amfi 2",
    description: "Mekanik: hareket, kuvvet, enerji ve momentum; haftalık laboratuvar çalışmalarıyla." },
  { code: "BIL102", name: "Programlamaya Giriş", limit: 3, credits: 3, ects: 5, instructor: "BIL", wd: 3, hour: 9, len: 3, room: "Mühendislik Fakültesi Lab-3",
    description: "Python ile programlamanın temelleri: veri tipleri, kontrol yapıları, fonksiyonlar ve dosyalar." },
  { code: "ENG101", name: "Akademik İngilizce", limit: 5, credits: 2, ects: 3, instructor: "ENG", wd: 4, hour: 15, len: 2, room: "Yabancı Diller Y-104",
    description: "Akademik okuma, yazma ve sunum becerileri." },
];

// Attendance for the 5 most recent past sessions (oldest first), keyed "studentNo:courseCode".
// Older sessions and anything not listed are fully attended.
const A: Status = "attended", P: Status = "partial", M: Status = "missed";
const ATTENDANCE: Record<string, Status[]> = {
  "20230001:FIZ101": [M, A, M, P, M],
  "20230001:MAT101": [A, A, M, A, A],
  "20230002:MAT101": [A, A, A, P, A],
  "20230003:BIL102": [A, M, A, A, M],
};

// [title, kind, weight, isFinal]; Vize 1 + Kısa Sınav 1 graded, Vize 2 and Final scheduled.
const GRADE_ITEMS: [string, string, number, boolean][] = [
  ["Vize 1", "exam", 30, false],
  ["Kısa Sınav 1", "quiz", 10, false],
  ["Ödev", "assignment", 10, false],
  ["Vize 2", "exam", 20, false],
  ["Final", "exam", 30, true],
];

/** Fixed-date public holidays (MM-DD): no classes on these days. */
const HOLIDAYS: [string, string][] = [
  ["01-01", "Yılbaşı"], ["04-23", "Ulusal Egemenlik ve Çocuk Bayramı"], ["05-01", "Emek ve Dayanışma Günü"],
  ["05-19", "Atatürk'ü Anma, Gençlik ve Spor Bayramı"], ["07-15", "Demokrasi ve Milli Birlik Günü"],
  ["08-30", "Zafer Bayramı"], ["10-29", "Cumhuriyet Bayramı"],
];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FIRST_WEEK = -5; // the term's first teaching week, relative to the current week
const LAST_WEEK = 4; // last teaching week; finals follow
const SCORES: Record<string, [number, number]> = {
  "20230001:MAT101": [45, 60],
  "20230001:FIZ101": [58, 70],
  "20230001:BIL102": [72, 80],
  "20230001:ENG101": [66, 75],
  "20230002:MAT101": [82, 90],
  "20230002:FIZ101": [75, 85],
  "20230002:BIL102": [88, 95],
  "20230002:ENG101": [79, 84],
  "20230003:MAT101": [64, 70],
  "20230003:FIZ101": [55, 62],
  "20230003:BIL102": [70, 65],
  "20230003:ENG101": [91, 88],
};

export function seed(db: DatabaseSync, now: Date): void {
  // Day offsets from `now`, snapped to a realistic campus wall-clock time (Europe/Istanbul by default).
  const atTime = (days: number, h: number, m: number) =>
    atLocalTime(new Date(now.getTime() + days * DAY), h, m, config.campusTz).toISOString();
  const at = (days: number) => new Date(now.getTime() + days * DAY).toISOString(); // graded_at only
  const dueAt = (days: number) => atTime(days, 23, 59); // assignments and projects
  // Week-based calendar: day offset of weekday wd (0 = Monday) in week k (0 = the current week).
  const mondayOffset = -WEEKDAYS.indexOf(weekday(now, config.campusTz));
  const wk = (k: number, wd: number) => mondayOffset + 7 * k + wd;
  const localDate = (days: number) => toLocalText(new Date(now.getTime() + days * DAY), config.campusTz).slice(0, 10);
  const isHoliday = (days: number) => HOLIDAYS.some(([md]) => localDate(days).slice(5) === md);
  db.exec("BEGIN");
  try {
    const insStudent = db.prepare(
      "INSERT INTO students (name, student_no, email, password_hash) VALUES (?,?,?,?)");
    const studentId: Record<string, number> = {};
    for (const s of STUDENTS) {
      studentId[s.no] = Number(insStudent.run(s.name, s.no, s.email, hashPassword(PASSWORD)).lastInsertRowid);
    }

    const insInstructor = db.prepare(
      "INSERT INTO instructors (name, title, email, office, office_hours) VALUES (?,?,?,?,?)");
    const instructorId: Record<string, number> = {};
    for (const i of INSTRUCTORS) {
      instructorId[i.key] = Number(insInstructor.run(i.name, i.title, i.email, i.office, i.hours).lastInsertRowid);
    }

    const insCourse = db.prepare(
      "INSERT INTO courses (code, name, term, absence_limit, credits, ects, description, instructor_id) VALUES (?,?,?,?,?,?,?,?)");
    const courseId: Record<string, number> = {};
    for (const c of COURSES) {
      courseId[c.code] = Number(insCourse.run(
        c.code, c.name, TERM, c.limit, c.credits, c.ects, c.description, instructorId[c.instructor]).lastInsertRowid);
    }

    const insEnroll = db.prepare("INSERT INTO enrollments (student_id, course_id) VALUES (?,?)");
    const insSession = db.prepare("INSERT INTO class_sessions (course_id, starts_at, ends_at, room) VALUES (?,?,?,?)");
    const insAtt = db.prepare("INSERT INTO attendance (session_id, student_id, status) VALUES (?,?,?)");
    const insItem = db.prepare(
      "INSERT INTO grade_items (course_id, title, kind, weight, max_score, is_final, graded_at) VALUES (?,?,?,?,100,?,?)");
    const insGrade = db.prepare("INSERT INTO grades (grade_item_id, student_id, score) VALUES (?,?,?)");

    for (const c of COURSES) {
      const cid = courseId[c.code];
      for (const s of STUDENTS) insEnroll.run(studentId[s.no], cid);

      // One weekly session per teaching week on the course's weekday, skipping public holidays.
      const sessionIds: { id: number; past: boolean }[] = [];
      for (let k = FIRST_WEEK; k <= LAST_WEEK; k++) {
        const day = wk(k, c.wd);
        if (isHoliday(day)) continue;
        const start = atTime(day, c.hour, 0);
        const end = atTime(day, c.hour + c.len, 0);
        const id = Number(insSession.run(cid, start, end, c.room).lastInsertRowid);
        sessionIds.push({ id, past: new Date(start).getTime() < now.getTime() });
      }
      const past = sessionIds.filter((x) => x.past);
      for (const s of STUDENTS) {
        const pattern = ATTENDANCE[`${s.no}:${c.code}`] ?? [];
        const offset = past.length - pattern.length; // pattern covers the most recent sessions
        past.forEach((x, i) =>
          insAtt.run(x.id, studentId[s.no], (i >= offset ? pattern[i - offset] : undefined) ?? "attended"));
      }

      GRADE_ITEMS.forEach(([title, kind, weight, isFinal], idx) => {
        const gradedAt = idx < 2 ? at(-14) : null;
        const itemId = Number(insItem.run(cid, title, kind, weight, isFinal ? 1 : 0, gradedAt).lastInsertRowid);
        if (idx < 2) {
          for (const s of STUDENTS) insGrade.run(itemId, studentId[s.no], SCORES[`${s.no}:${c.code}`][idx]);
        }
      });
    }

    const insDl = db.prepare(
      "INSERT INTO deadlines (course_id, title, kind, due_at, location, notes, duration_minutes) VALUES (?,?,?,?,?,?,?)");
    const dl = (...a: [number, string, string, string, string | null, string | null, number | null]) =>
      Number(insDl.run(...a).lastInsertRowid);
    const hall = "Mühendislik Fakültesi A-201";
    // Exams never land on a public holiday: slide to the next working weekday.
    const examAt = (k: number, wd: number) => {
      let day = wk(k, wd);
      while (isHoliday(day) || [0, 6].includes(new Date(localDate(day) + "T12:00:00Z").getUTCDay())) day++;
      return atTime(day, 10, 0);
    };
    dl(courseId.MAT101, "Problem Seti 5", "assignment", dueAt(wk(1, 0)), null, "Ders portalından teslim edin", null);
    dl(courseId.BIL102, "Dönem Projesi", "project", dueAt(wk(2, 0)), null, "Laboratuvar oturumunda sunulacak", null);
    const fizMid = dl(courseId.FIZ101, "Vize 2", "exam", examAt(2, 1), hall, "Öğrenci kimliğinizi getirin", 90);
    const matMid = dl(courseId.MAT101, "Vize 2", "exam", examAt(2, 3), hall, "Hesap makinesi kullanılamaz", 120);
    dl(courseId.ENG101, "Kompozisyon 1", "assignment", dueAt(wk(0, 2)), null, null, null);
    // Final week: the week after the last teaching week, and the one after.
    const engFin = dl(courseId.ENG101, "Final Sınavı", "exam", examAt(5, 0), hall, null, 100);
    const matFin = dl(courseId.MAT101, "Final Sınavı", "exam", examAt(5, 2), "Fen Fakültesi Amfi 1", "Hesap makinesi kullanılamaz", 120);
    const fizFin = dl(courseId.FIZ101, "Final Sınavı", "exam", examAt(5, 4), "Fen Fakültesi Amfi 2", "Öğrenci kimliğinizi getirin", 120);
    const bilFin = dl(courseId.BIL102, "Final Sınavı", "exam", examAt(6, 1), "Mühendislik Fakültesi Lab-3", "Bilgisayar başında uygulamalı sınav", 150);

    // Exam seats (each student sees only their own).
    const insSeat = db.prepare("INSERT INTO exam_seats (deadline_id, student_id, seat) VALUES (?,?,?)");
    STUDENTS.forEach((s, i) => {
      insSeat.run(fizMid, studentId[s.no], `B${12 + i * 3}`);
      insSeat.run(matMid, studentId[s.no], `C${4 + i * 5}`);
      insSeat.run(engFin, studentId[s.no], `A${7 + i * 2}`);
      insSeat.run(matFin, studentId[s.no], `D${3 + i * 4}`);
      insSeat.run(fizFin, studentId[s.no], `E${10 + i * 2}`);
      insSeat.run(bilFin, studentId[s.no], `PC-${5 + i}`);
    });

    // Course materials, one item per week so far plus extras.
    const insMat = db.prepare(
      "INSERT INTO course_materials (course_id, title, kind, url, week, published_at) VALUES (?,?,?,?,?,?)");
    const TOPICS: Record<string, string[]> = {
      MAT101: ["Fonksiyonlar", "Limit", "Süreklilik", "Türev", "Zincir kuralı", "Türev uygulamaları", "Optimizasyon", "Belirsiz integral", "Belirli integral", "İntegral uygulamaları"],
      FIZ101: ["Birimler ve vektörler", "Kinematik", "Newton yasaları", "İş ve enerji", "Momentum", "Dönme hareketi", "Tork", "Kütle çekimi", "Salınımlar", "Akışkanlar"],
      BIL102: ["Python'a giriş", "Değişkenler ve tipler", "Koşullar", "Döngüler", "Fonksiyonlar", "Listeler ve dosyalar", "Sözlükler", "Hata yakalama", "Modüller", "Proje çalışması"],
      ENG101: ["Ders tanıtımı", "Akademik okuma", "Paragraf yapısı", "Kaynak gösterme", "Kompozisyon taslağı", "Sunum", "Tartışma", "Özet yazma", "Eleştirel okuma", "Tekrar"],
    };
    for (const c of COURSES) {
      // Slides go up right after each class that has already happened (none on holidays).
      for (let k = FIRST_WEEK; k <= LAST_WEEK; k++) {
        const day = wk(k, c.wd);
        const posted = atTime(day, c.hour + c.len, 0);
        if (isHoliday(day) || new Date(posted).getTime() > now.getTime()) continue;
        const week = k - FIRST_WEEK + 1;
        insMat.run(courseId[c.code], `Hafta ${week}: ${TOPICS[c.code][week - 1]}`, "slides",
          `https://lms.paumcp.example/${c.code.toLowerCase()}/week${week}.pdf`, week, posted);
      }
    }
    insMat.run(courseId.MAT101, "Vize 2 deneme soruları", "notes", "https://lms.paumcp.example/mat101/midterm2-practice.pdf", -FIRST_WEEK + 1, atTime(-2, 18, 0));
    insMat.run(courseId.FIZ101, "Lab 6 föyü", "reading", "https://lms.paumcp.example/fiz101/lab6.pdf", -FIRST_WEEK + 1, atTime(-2, 16, 0));
    insMat.run(courseId.BIL102, "Ders kaydı: Listeler ve dosyalar", "video", "https://lms.paumcp.example/bil102/week6-video", -FIRST_WEEK + 1, atTime(-1, 20, 0));

    // Transcripts from earlier terms (2025-2026), for GPA.
    const insDone = db.prepare(
      "INSERT INTO completed_courses (student_id, code, name, credits, term, letter) VALUES (?,?,?,?,?,?)");
    const TRANSCRIPT: Record<string, [string, string, number, string, string][]> = {
      "20230001": [["MAT100", "Matematiğe Giriş", 3, "2025-2026 Güz", "CB"], ["TUR101", "Türk Dili I", 2, "2025-2026 Güz", "BA"],
        ["ATA101", "Atatürk İlkeleri ve İnkılap Tarihi I", 2, "2025-2026 Güz", "BB"], ["FIZ100", "Temel Fizik", 3, "2025-2026 Bahar", "DC"],
        ["BIL101", "Bilgisayar Okuryazarlığı", 3, "2025-2026 Bahar", "BB"]],
      "20230002": [["MAT100", "Matematiğe Giriş", 3, "2025-2026 Güz", "AA"], ["TUR101", "Türk Dili I", 2, "2025-2026 Güz", "BA"],
        ["ATA101", "Atatürk İlkeleri ve İnkılap Tarihi I", 2, "2025-2026 Güz", "AA"], ["FIZ100", "Temel Fizik", 3, "2025-2026 Bahar", "BA"],
        ["BIL101", "Bilgisayar Okuryazarlığı", 3, "2025-2026 Bahar", "AA"]],
      "20230003": [["MAT100", "Matematiğe Giriş", 3, "2025-2026 Güz", "CC"], ["TUR101", "Türk Dili I", 2, "2025-2026 Güz", "AA"],
        ["ATA101", "Atatürk İlkeleri ve İnkılap Tarihi I", 2, "2025-2026 Güz", "BA"], ["FIZ100", "Temel Fizik", 3, "2025-2026 Bahar", "CB"],
        ["BIL101", "Bilgisayar Okuryazarlığı", 3, "2025-2026 Bahar", "BB"]],
    };
    for (const s of STUDENTS) for (const t of TRANSCRIPT[s.no]) insDone.run(studentId[s.no], ...t);

    // Campus-wide academic calendar (dates in campus time).
    const dateAt = (days: number) => toLocalText(new Date(now.getTime() + days * DAY), config.campusTz).slice(0, 10);
    const insEvent = db.prepare(
      "INSERT INTO calendar_events (title, kind, starts_on, ends_on, notes) VALUES (?,?,?,?,?)");
    insEvent.run("Güz dönemi", "term", dateAt(wk(FIRST_WEEK, 0)), dateAt(wk(6, 4)), "Dersler final haftasının son gününe kadar sürer.");
    insEvent.run("Ders ekle-bırak dönemi", "registration", dateAt(wk(FIRST_WEEK, 0)), dateAt(wk(FIRST_WEEK, 4)), "Ders değişiklikleri öğrenci bilgi sistemi üzerinden yapılır.");
    insEvent.run("Dersten çekilme son günü", "registration", dateAt(wk(1, 3)), dateAt(wk(1, 3)), "W notuyla dersten çekilmek için son gün.");
    insEvent.run("Vize haftası", "exam_week", dateAt(wk(2, 0)), dateAt(wk(2, 4)), null);
    insEvent.run("Kariyer Günleri", "event", dateAt(wk(1, 4)), dateAt(wk(1, 4)), "Kongre ve Kültür Merkezi, 10:00-17:00.");
    insEvent.run("Final haftası", "exam_week", dateAt(wk(5, 0)), dateAt(wk(6, 4)), null);
    // Public holidays within a year either side of today.
    for (let d = -180; d <= 180; d++) {
      const h = HOLIDAYS.find(([md]) => localDate(d).slice(5) === md);
      if (h) insEvent.run(h[1], "holiday", dateAt(d), dateAt(d), "Resmi tatil, ders yapılmaz.");
    }
    insEvent.run("Bahar dönemi ders kayıtları", "registration", dateAt(wk(8, 0)), dateAt(wk(8, 4)), "Danışman onayı gereklidir.");

    // Announcements: campus-wide (course_id NULL) and per course.
    const insAnn = db.prepare(
      "INSERT INTO announcements (course_id, title, body, author, published_at) VALUES (?,?,?,?,?)");
    insAnn.run(null, "Sınav haftalarında kütüphane 7/24 açık", "Merkez kütüphane vize haftasının başından itibaren 7/24 açık olacaktır.", "Kütüphane Daire Başkanlığı", atTime(-1, 9, 30));
    insAnn.run(courseId.FIZ101, "Lab 6 yeri değişti", "Bu haftaki laboratuvar Fen Fakültesi Lab-2'ye taşındı. Saat aynı.", "Doç. Dr. Zeynep Arslan", atTime(-2, 16, 0));
    insAnn.run(courseId.MAT101, "Vize 2 konuları", "Vize 2, 4-6. bölümleri kapsar: türev ve uygulamaları.", "Prof. Dr. Ahmet Öztürk", atTime(-3, 11, 0));
    insAnn.run(courseId.BIL102, "Proje grupları", "Proje grup listenizi cuma gününe kadar e-postayla gönderin.", "Dr. Öğr. Üyesi Can Şahin", atTime(-5, 14, 0));
    insAnn.run(null, "Ring saatleri değişti", "Pazartesiden itibaren kampüs servisleri 07:30-10:00 arasında 15 dakikada bir kalkacaktır.", "Öğrenci İşleri Daire Başkanlığı", atTime(-20, 10, 0));

    // Cafeteria menu for the next 7 days.
    const insMenu = db.prepare(
      "INSERT INTO cafeteria_menu (date, meal, items, calories, vegetarian_option) VALUES (?,?,?,?,?)");
    const LUNCH = [
      ["Mercimek çorbası", "Tavuk sote", "Bulgur pilavı", "Ayran"],
      ["Ezogelin çorbası", "Karnıyarık", "Pirinç pilavı", "Cacık"],
      ["Domates çorbası", "Izgara köfte", "Patates püresi", "Mevsim salata"],
      ["Yayla çorbası", "Etli nohut", "Pirinç pilavı", "Turşu"],
      ["Tarhana çorbası", "Fırın makarna", "Yoğurt", "Sütlaç"],
      ["Sebze çorbası", "Tavuk döner", "Bulgur pilavı", "Ayran"],
      ["Mercimek çorbası", "Mantı", "Mevsim salata", "Revani"],
    ];
    const VEG = ["Zeytinyağlı fasulye", "İmam bayıldı", "Sebzeli güveç", "Nohut yemeği", "Mücver", "Falafel", "Ispanaklı börek"];
    for (let d = 0; d < 7; d++) {
      insMenu.run(dateAt(d), "breakfast", JSON.stringify(["Beyaz peynir", "Zeytin", "Haşlanmış yumurta", "Simit", "Çay"]), 550, null);
      insMenu.run(dateAt(d), "lunch", JSON.stringify(LUNCH[d]), 900, VEG[d]);
      insMenu.run(dateAt(d), "dinner", JSON.stringify(LUNCH[(d + 3) % 7]), 850, VEG[(d + 3) % 7]);
    }

    // Local advertisers near campus (Kınıklı) and their sponsored offers. Tags say which tools may show them.
    const insAdv = db.prepare("INSERT INTO advertisers (name, category, address, distance_m, phone) VALUES (?,?,?,?,?)");
    const insOffer = db.prepare(
      "INSERT INTO sponsored_offers (advertiser_id, title, details, tags, priority, valid_from, valid_until) VALUES (?,?,?,?,?,?,?)");
    const adv = (name: string, category: string, address: string, distance: number, phone: string) =>
      Number(insAdv.run(name, category, address, distance, phone).lastInsertRowid);
    const offer = (a: number, title: string, details: string, tags: string[], priority: number, untilDays = 30) =>
      insOffer.run(a, title, details, JSON.stringify(tags), priority, at(-7), at(untilDays));
    const pide = adv("Kınıklı Pide Salonu", "restoran", "Kınıklı Mah. Hüseyin Yılmaz Cd. No:12", 450, "0258 211 00 01");
    const burger = adv("Kampüs Burger", "restoran", "Kınıklı Mah. Üniversite Cd. No:5", 300, "0258 211 00 02");
    const kebap = adv("Denizli Kebap Evi", "restoran", "Kınıklı Mah. Çamlık Sk. No:3", 800, "0258 211 00 03");
    const kirtasiye = adv("Kırtasiye Dünyası Fotokopi", "kırtasiye", "Kınıklı Mah. Üniversite Cd. No:9", 250, "0258 211 00 04");
    const kitabevi = adv("Kampüs Kitabevi", "kitabevi", "Kampüs Çarşısı No:2", 150, "0258 211 00 05");
    const kahve = adv("Kahve Durağı", "kafe", "Kampüs Çarşısı No:7", 120, "0258 211 00 06");
    const sakin = adv("Sakin Köşe Kafe", "kafe", "Kınıklı Mah. Çamlık Sk. No:8", 350, "0258 211 00 07");
    offer(burger, "Öğrenci menüsü 129 TL", "Burger + patates + içecek, öğrenci kimliğiyle her gün 11:00-16:00.", ["food"], 3);
    offer(pide, "Kıymalı pide + ayran 110 TL", "Öğrenci kimliğiyle %15 indirim, kampüse ücretsiz paket servis.", ["food"], 2);
    offer(kebap, "Akşam menüsü 2 kişi 300 TL", "Adana veya Urfa, salata ve ayran dahil. Hafta içi 17:00 sonrası.", ["food"], 1);
    offer(kirtasiye, "Slayt çıktısı sayfası 1 TL", "PDF'i WhatsApp'tan gönder, 10 dakikada hazır. Spiralli cilt 25 TL.", ["printing"], 3);
    offer(kitabevi, "Ders kitaplarında %20 öğrenci indirimi", "Matematik ve Fizik kaynak kitapları stokta; ikinci el kitap alım satımı.", ["printing", "study"], 2);
    offer(kahve, "Sınav haftası: 2 kahve 1 fiyatına", "Vize ve final haftalarında 22:00'ye kadar açık, sessiz çalışma alanı.", ["study", "coffee", "study_cafe"], 2);
    offer(sakin, "Ders çalışmak için rahat ve sakin bir ortam", "Sessiz çalışma salonu, hızlı Wi-Fi ve priz her masada. Öğrencilere sınırsız çay 50 TL, 24:00'e kadar açık.", ["study_cafe"], 3);

    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = config.dbPath;
  mkdirSync(dirname(path), { recursive: true });
  for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true });
  const db = openDb(path);
  seed(db, new Date());
  db.close();
  console.log(`Seeded ${path}`);
}
