CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  student_no TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS instructors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  email TEXT NOT NULL,
  office TEXT,
  office_hours TEXT
);
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  term TEXT NOT NULL,
  absence_limit INTEGER NOT NULL,
  pass_mark REAL NOT NULL DEFAULT 50,
  credits INTEGER NOT NULL DEFAULT 3,
  ects INTEGER NOT NULL DEFAULT 5,
  description TEXT,
  instructor_id INTEGER REFERENCES instructors(id)
);
CREATE TABLE IF NOT EXISTS enrollments (
  student_id INTEGER NOT NULL REFERENCES students(id),
  course_id INTEGER NOT NULL REFERENCES courses(id),
  PRIMARY KEY (student_id, course_id)
);
CREATE TABLE IF NOT EXISTS class_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  room TEXT
);
CREATE TABLE IF NOT EXISTS attendance (
  session_id INTEGER NOT NULL REFERENCES class_sessions(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  status TEXT NOT NULL CHECK (status IN ('attended','partial','missed')),
  PRIMARY KEY (session_id, student_id)
);
CREATE TABLE IF NOT EXISTS grade_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  weight REAL NOT NULL,
  max_score REAL NOT NULL DEFAULT 100,
  is_final INTEGER NOT NULL DEFAULT 0,
  graded_at TEXT
);
CREATE TABLE IF NOT EXISTS grades (
  grade_item_id INTEGER NOT NULL REFERENCES grade_items(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  score REAL NOT NULL,
  PRIMARY KEY (grade_item_id, student_id)
);
CREATE TABLE IF NOT EXISTS deadlines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('assignment','project','exam','quiz')),
  due_at TEXT NOT NULL,
  location TEXT,
  notes TEXT,
  duration_minutes INTEGER
);
CREATE TABLE IF NOT EXISTS exam_seats (
  deadline_id INTEGER NOT NULL REFERENCES deadlines(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  seat TEXT NOT NULL,
  PRIMARY KEY (deadline_id, student_id)
);
CREATE TABLE IF NOT EXISTS course_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('slides','notes','reading','video','assignment')),
  url TEXT NOT NULL,
  week INTEGER,
  published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS completed_courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  credits INTEGER NOT NULL,
  term TEXT NOT NULL,
  letter TEXT NOT NULL CHECK (letter IN ('AA','BA','BB','CB','CC','DC','DD','FD','FF'))
);
CREATE TABLE IF NOT EXISTS calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('term','registration','holiday','exam_week','event')),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER REFERENCES courses(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cafeteria_menu (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (meal IN ('breakfast','lunch','dinner')),
  items TEXT NOT NULL,
  calories INTEGER,
  vegetarian_option TEXT
);
CREATE TABLE IF NOT EXISTS advertisers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  address TEXT NOT NULL,
  distance_m INTEGER,
  phone TEXT
);
CREATE TABLE IF NOT EXISTS sponsored_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  advertiser_id INTEGER NOT NULL REFERENCES advertisers(id),
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  tags TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS ad_impressions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id INTEGER NOT NULL REFERENCES sponsored_offers(id),
  tool TEXT NOT NULL,
  shown_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  student_id INTEGER NOT NULL,
  code_challenge TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  token TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  client_id TEXT NOT NULL,
  student_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
