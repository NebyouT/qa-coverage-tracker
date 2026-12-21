export type Band = { name: string; from: number };
export type Department = { code: string; name: string };
export type Period = { academicYear: string; semester: string; reportType: string };

/** A yes/no question asked to both teachers and students for every course. */
export type Question = {
  key: string;
  /** Wording for teachers, e.g. "Have you given a quiz?" */
  teacher: string;
  /** Wording for students, e.g. "Have you taken a quiz?" */
  student: string;
  /** Only asked for courses with a lab */
  labOnly?: boolean;
};

/** key -> 'yes' | 'no' */
export type Answers = Record<string, 'yes' | 'no'>;

export type Settings = {
  /** Which parts of the system are switched on */
  modules: { qa: boolean; allocation: boolean };
  allocation: AllocationSettings;
  /** Yes/no questions asked for every course (same for teachers and students) */
  questions: Question[];
  /** Top line of exported offering sheets */
  institution: string;
  schoolName: string;
  departments: Department[];
  years: number[];
  semesters: string[];
  reportTypes: string[];
  /** Weight of lecture coverage when the course has a lab (lab weight = 1 - this). */
  lectureWeight: number;
  midBands: Band[];
  finalBands: Band[];
  /** The period teachers and students currently report for. */
  period: Period;
  /** Quick-note chips teachers can tap instead of typing remarks. */
  tags: string[];
  /** Chapters of difference between teacher and students' median that raises a flag. */
  gapThreshold: number;
  /** Teaching weeks in a semester: default "total lab sessions" for a course with a lab (one session a week). */
  weeksPerSemester: number;
  /** Lab sessions of difference between a course's lab sections that raises a flag. */
  labGapThreshold: number;
  teachersOpen: boolean;
  studentsOpen: boolean;
};

/** source: 'admin' | 'import' | 'teacher' (the teacher added their own name; not approved yet) */
export type Teacher = { id: number; name: string; department: string; active: boolean; source: string };

/** Teacher with the profile used for course allocation. */
export type TeacherProfile = Teacher & {
  /** BSc | MSc | PhD | Other */
  degree: string;
  experience: number | null;
  /** Field of study / educational background */
  specialization: string;
  /** Active | Part-time | Study leave | Contract */
  status: string;
  /** Course titles taught before, one per line */
  past_courses: string;
  /** Non-teaching loads, as in the course offering sheet (hours) */
  research: number;
  position_load: number;
  hdp: number;
  batch_advisor: number;
  project_advisor: number;
  qa_committee: number;
  /** Personal maximum load; empty = standard load + allowed overload */
  max_load: number | null;
  notes: string;
  /** Academic rank, e.g. "Assist. Professor" */
  rank: string;
  /** This teacher's standard load (9 or 12 in the offering sheets); empty = Settings */
  std_load: number | null;
  /** Other hours added to the total (e.g. "+6" for masters classes / instructional design) */
  other_load: number;
  /** A 4-digit PIN is set for course selection */
  pin_set: boolean;
};

/** One sending of course choices. */
export type ChoiceSubmission = {
  id: string;
  created_at: string;
  teacher_id: number;
  academic_year: string;
  semester: string;
  /** pin: sent with the teacher's PIN · request: sent without it (forgot PIN / someone else used the name) · admin */
  kind: 'pin' | 'request' | 'admin';
  /** active: counts · pending: waits for the admin to confirm · accepted: confirmed by the admin · rejected */
  status: 'active' | 'pending' | 'accepted' | 'rejected';
  device: string;
  ip: string;
  user_agent: string;
  contact: string;
  reason: string;
};

export type ChoiceEvent = {
  id: number;
  created_at: string;
  teacher_id: number;
  /** first_pin | submit | edit | request | pin_fail | blocked | admin_accept | admin_reject | admin_reset_pin | admin_reset_limit */
  kind: string;
  detail: string;
  device: string;
  ip: string;
};

/** lecture + lab + tutorial, or only one part */
export type CoursePart = 'all' | 'lecture' | 'lab';

export type CourseChoice = {
  id: number;
  created_at: string;
  submission: string;
  teacher_id: number;
  course_id: number;
  priority: number;
  part: CoursePart;
  academic_year: string;
  semester: string;
  note: string;
};

export type Allocation = {
  id: number;
  created_at: string;
  course_id: number;
  teacher_id: number;
  part: CoursePart;
  /** draft | final */
  status: string;
  /** manual | auto */
  source: string;
};

export type AllocationSettings = {
  academicYear: string;
  semester: string;
  /** Teachers can send course choices */
  open: boolean;
  /** Teachers can see the courses given to them */
  published: boolean;
  deadline: string;
  /** Standard load per teacher (hours), 12 in the offering sheet */
  standardLoad: number;
  /** Extra hours allowed above the standard load when allocating automatically */
  maxOverload: number;
  /** Weight of one lab hour and one tutorial hour compared with a lecture hour (0.67 in the offering sheet) */
  labFactor: number;
  tutFactor: number;
  /** Number of ranked choices asked for (more can be added) */
  minChoices: number;
  /** Most courses one teacher gets from automatic allocation (0 = no limit) */
  maxCoursesPerTeacher: number;
  /** How many times one name may send choices in a round (first + edits + requests) */
  maxSubmissions: number;
  /** Link to the Telegram group shown when someone needs help */
  telegramLink: string;
};

export type Course = {
  id: number;
  academic_year: string;
  semester: string;
  /** Department (QA team) that offers the course */
  department: string;
  /** Department of the students taking it (e.g. IE for a course SE teaches to IE). Empty = same as department. */
  student_dept: string;
  /** Section of that class, e.g. "Sec 1" (empty when there is one class) */
  section: string;
  year_of_study: number;
  batch: string;
  /** Optional: the course offering file has titles only */
  code: string;
  name: string;
  crhr: number | null;
  total_chapters: number | null;
  has_lab: boolean;
  /** Expected lab sessions per lab section for the semester */
  total_lab_sessions: number | null;
  students: number | null;
  /** Weekly contact hours from the course offering (null = unknown) */
  lec_hours: number | null;
  lab_hours: number | null;
  tut_hours: number | null;
  lec_sections: number | null;
  lab_sections: number | null;
  tut_sections: number | null;
  /** "Sem.r" column of the offering (semester of the course in the curriculum) */
  curriculum_semester: string;
  /** 'admin' | 'import' | 'teacher' (added by a teacher, not yet approved) */
  source: string;
  teacher_ids: number[];
};

export type Review = 'pending' | 'verified' | 'rejected';

export type TeacherReport = {
  id: number;
  created_at: string;
  academic_year: string;
  semester: string;
  report_type: string;
  teacher_id: number | null;
  teacher_name: string;
  course_id: number | null;
  department: string;
  student_dept: string;
  section: string;
  year_of_study: number | null;
  batch: string;
  course_code: string;
  course_name: string;
  crhr: number | null;
  total_chapters: number | null;
  chapters_covered: number | null;
  has_lab: boolean;
  total_lab_sessions: number | null;
  /** Average over lab sections when there is more than one */
  labs_covered: number | null;
  /** Labs done per lab section, e.g. "8|6" (empty for one section) */
  labs_by_section: string;
  tutorials_done: number | null;
  /** JSON of Answers */
  answers: string;
  tags: string;
  remarks: string;
  review: Review;
  device: string;
};

export type StudentReport = {
  id: number;
  created_at: string;
  submission: string;
  academic_year: string;
  semester: string;
  report_type: string;
  student_name: string;
  department: string;
  year_of_study: number | null;
  course_id: number | null;
  course_code: string;
  course_name: string;
  chapters_covered: number | null;
  labs_covered: number | null;
  /** Which lab section the student is in (1, 2, …) when the course has several */
  lab_section: number | null;
  /** JSON of Answers */
  answers: string;
  comment: string;
  review: Review;
  device: string;
};

export type PublicTeacher = { id: number; name: string; department: string };
