import { classLabel, courseKey } from './normalize';
import type { Allocation, AllocationSettings, ChoiceSubmission, Course, CourseChoice, CoursePart, TeacherProfile } from './types';

/**
 * Course allocation rules, taken from the department's course offering sheet:
 *   course load  = lecture hours × lecture sections + 0.67 × (lab hours × lab sections + tutorial hours × tutorial sections)
 *   teacher Sum  = course loads + Research + Position + HDP + Batch advisor + Project advisor + QA committee
 *   Over load    = Total load − 12 (standard load)
 * The 0.67 factors and the 12-hour standard load are editable in Allocation → Settings.
 */

type LoadSettings = Pick<AllocationSettings, 'labFactor' | 'tutFactor'>;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Hours × sections; a part with hours but no section count is taught once. */
const weekly = (hours: number | null, sections: number | null) => (!hours || hours <= 0 ? 0 : hours * (sections === null ? 1 : sections));

/** Contact hours and weighted load of one course (or one part of it). */
export function courseLoad(c: Course, part: CoursePart, s: LoadSettings) {
  // Courses without an hours breakdown (e.g. added by hand) count their credit hours as lecture hours.
  const noBreakdown = c.lec_hours === null && c.lab_hours === null && c.tut_hours === null;
  const lec = noBreakdown ? (c.crhr ?? 0) : weekly(c.lec_hours, c.lec_sections);
  const lab = weekly(c.lab_hours, c.lab_sections);
  const tut = weekly(c.tut_hours, c.tut_sections);
  const parts = {
    lecture: part === 'lab' ? 0 : lec,
    lab: part === 'lecture' ? 0 : lab,
    tutorial: part === 'lab' ? 0 : tut,
  };
  return {
    ...parts,
    load: r2(parts.lecture + s.labFactor * parts.lab + s.tutFactor * parts.tutorial),
  };
}

export const extraLoad = (t: TeacherProfile) =>
  r2((t.research || 0) + (t.position_load || 0) + (t.hdp || 0) + (t.batch_advisor || 0) + (t.project_advisor || 0) + (t.qa_committee || 0) + (t.other_load || 0));

/** The teacher's standard load: their own (9 or 12 in the offering sheets) or the one in Settings. */
export const stdLoad = (t: TeacherProfile, s: Pick<AllocationSettings, 'standardLoad'>) => (t.std_load && t.std_load > 0 ? t.std_load : s.standardLoad);

/** Highest load the automatic allocation may give this teacher. */
export const loadCap = (t: TeacherProfile, s: AllocationSettings) => (t.max_load && t.max_load > 0 ? t.max_load : stdLoad(t, s) + s.maxOverload);

export const partLabel = (p: CoursePart) => (p === 'lecture' ? 'Lecture only' : p === 'lab' ? 'Lab only' : 'Lecture + lab');

/** Latest submission of each teacher in the round (older submissions are kept in the database but not used). */
/**
 * The set of choices that counts for each teacher:
 *  1. the newest set the admin accepted, otherwise
 *  2. the newest set sent with the teacher's PIN.
 * Requests sent without the PIN (pending) and rejected sets never count until the admin accepts them.
 * Without submission records (older data) the newest set counts.
 */
export function latestChoices(choices: CourseChoice[], submissions?: ChoiceSubmission[]): CourseChoice[] {
  const meta = new Map((submissions ?? []).map((s) => [s.id, s]));
  const when = new Map<string, number>();
  for (const c of choices) {
    const t = +new Date(c.created_at);
    if (!when.has(c.submission) || t > when.get(c.submission)!) when.set(c.submission, t);
  }
  const rank = (sub: string) => {
    const m = meta.get(sub);
    if (!m) return 1; // older data without a submission record
    if (m.status === 'accepted') return 2;
    if (m.status === 'active') return 1;
    return 0; // pending / rejected
  };
  const chosen = new Map<number, string>();
  for (const c of choices) {
    if (rank(c.submission) === 0) continue;
    const cur = chosen.get(c.teacher_id);
    if (!cur || rank(c.submission) > rank(cur) || (rank(c.submission) === rank(cur) && when.get(c.submission)! > when.get(cur)!)) {
      chosen.set(c.teacher_id, c.submission);
    }
  }
  return choices.filter((c) => chosen.get(c.teacher_id) === c.submission).sort((a, b) => a.priority - b.priority);
}

export const taughtBefore = (t: TeacherProfile, c: Course) => {
  const k = courseKey('', c.name);
  return t.past_courses
    .split(/\n|;/)
    .map((x) => x.trim())
    .filter(Boolean)
    .some((x) => courseKey('', x) === k || (c.code && courseKey(x, '') === courseKey(c.code, '')));
};

const DEGREE_PTS: Record<string, number> = { phd: 8, msc: 5, ma: 5, mba: 5, bsc: 2, ba: 2 };
const degreePts = (d: string) => DEGREE_PTS[d.toLowerCase().replace(/[^a-z]/g, '')] ?? 0;
const PRIORITY_PTS = [0, 40, 28, 18];

export type Candidate = {
  teacher: TeacherProfile;
  priority: number;
  part: CoursePart;
  taughtBefore: boolean;
  score: number;
  reasons: string[];
};

/** How well a teacher fits a course they chose (higher is better), with the reasons in words. */
export function scoreCandidate(t: TeacherProfile, c: Course, priority: number, currentLoad: number, s: AllocationSettings): Candidate & { part: CoursePart } {
  const reasons: string[] = [];
  let score = PRIORITY_PTS[priority] ?? 8;
  reasons.push(`${ordinal(priority)} choice`);
  const before = taughtBefore(t, c);
  if (before) {
    score += 15;
    reasons.push('taught it before');
  }
  const dp = degreePts(t.degree);
  if (dp) {
    score += dp;
    reasons.push(t.degree);
  }
  if (t.experience) {
    score += Math.min(t.experience, 15) * 0.6;
    reasons.push(`${t.experience} yr experience`);
  }
  if (t.department === c.department) score += 5;
  const cap = loadCap(t, s);
  const room = cap - currentLoad;
  score += Math.max(Math.min(room, 12), -12) * 0.8;
  return { teacher: t, priority, part: 'all', taughtBefore: before, score: r2(score), reasons };
}

export const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

export type CourseView = {
  course: Course;
  load: number;
  classLabel: string;
  /** Every teacher who chose it, best fit first */
  candidates: Candidate[];
  firstChoiceCount: number;
  assigned: (Allocation & { teacher: TeacherProfile | undefined })[];
  /** lecture and lab both covered */
  covered: boolean;
};

export type TeacherView = {
  teacher: TeacherProfile;
  choices: (CourseChoice & { course: Course | undefined })[];
  assigned: (Allocation & { course: Course | undefined; load: number; labHours: number })[];
  courseLoad: number;
  labHours: number;
  extra: number;
  total: number;
  overload: number;
  /** this teacher's standard load */
  std: number;
  cap: number;
  submittedAt: string | null;
};

export type AllocationView = {
  courses: CourseView[];
  teachers: TeacherView[];
  /** Courses several teachers put as 1st choice */
  clashes: CourseView[];
  /** Courses nobody chose */
  unchosen: CourseView[];
  unassigned: CourseView[];
  responded: number;
};

/** Everything the admin screens show, computed from the raw tables. */
export function buildView(args: {
  settings: AllocationSettings;
  courses: Course[];
  teachers: TeacherProfile[];
  choices: CourseChoice[];
  allocations: Allocation[];
  submissions?: ChoiceSubmission[];
}): AllocationView {
  const s = args.settings;
  const courses = args.courses.filter((c) => c.academic_year === s.academicYear && c.semester === s.semester);
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const teacherById = new Map(args.teachers.map((t) => [t.id, t]));
  const choices = latestChoices(
    args.choices.filter((c) => c.academic_year === s.academicYear && c.semester === s.semester && courseById.has(c.course_id)),
    args.submissions,
  );
  const allocations = args.allocations.filter((a) => courseById.has(a.course_id) && teacherById.has(a.teacher_id));

  const teacherLoad = new Map<number, number>();
  const teachers: TeacherView[] = args.teachers.map((t) => {
    const assigned = allocations
      .filter((a) => a.teacher_id === t.id)
      .map((a) => {
        const c = courseById.get(a.course_id)!;
        const l = courseLoad(c, a.part, s);
        return { ...a, course: c, load: l.load, labHours: l.lab };
      });
    const cl = r2(assigned.reduce((n, a) => n + a.load, 0));
    const extra = extraLoad(t);
    const total = r2(cl + extra);
    teacherLoad.set(t.id, total);
    const mine = choices.filter((c) => c.teacher_id === t.id);
    return {
      teacher: t,
      choices: mine.map((c) => ({ ...c, course: courseById.get(c.course_id) })),
      assigned,
      courseLoad: cl,
      labHours: r2(assigned.reduce((n, a) => n + a.labHours, 0)),
      extra,
      total,
      overload: r2(total - stdLoad(t, s)),
      std: stdLoad(t, s),
      cap: loadCap(t, s),
      submittedAt: mine.length ? mine.map((c) => c.created_at).sort().pop()! : null,
    };
  });

  const courseViews: CourseView[] = courses.map((c) => {
    const mine = choices.filter((x) => x.course_id === c.id);
    const candidates = mine
      .map((x) => {
        const t = teacherById.get(x.teacher_id);
        if (!t) return null;
        return { ...scoreCandidate(t, c, x.priority, teacherLoad.get(t.id) ?? 0, s), part: x.part };
      })
      .filter((x): x is Candidate => x !== null)
      .sort((a, b) => b.score - a.score);
    const assigned = allocations.filter((a) => a.course_id === c.id).map((a) => ({ ...a, teacher: teacherById.get(a.teacher_id) }));
    const parts = new Set(assigned.map((a) => a.part));
    const needsLab = (c.lab_hours ?? 0) > 0;
    const covered = parts.has('all') || (parts.has('lecture') && (!needsLab || parts.has('lab')));
    return {
      course: c,
      load: courseLoad(c, 'all', s).load,
      classLabel: classLabel(c),
      candidates,
      firstChoiceCount: mine.filter((x) => x.priority === 1).length,
      assigned,
      covered,
    };
  });

  return {
    courses: courseViews,
    teachers,
    clashes: courseViews.filter((c) => c.firstChoiceCount > 1),
    unchosen: courseViews.filter((c) => !c.candidates.length),
    unassigned: courseViews.filter((c) => !c.covered),
    responded: teachers.filter((t) => t.choices.length).length,
  };
}

export type Proposal = {
  course: Course;
  teacher: TeacherProfile;
  part: CoursePart;
  score: number;
  reasons: string[];
  loadAfter: number;
  /** Other candidates, best first */
  others: { name: string; score: number; why: string }[];
};

/**
 * Automatic allocation (suggestions only — the admin applies them).
 * Courses with the fewest candidates go first so they are not left without a teacher; each course goes to the
 * best-fitting teacher who chose it and still has room under their load limit (standard + allowed overload).
 * Courses that are already covered are left as they are.
 */
export function autoAllocate(args: {
  settings: AllocationSettings;
  courses: Course[];
  teachers: TeacherProfile[];
  choices: CourseChoice[];
  allocations: Allocation[];
  submissions?: ChoiceSubmission[];
}): { proposals: Proposal[]; leftOver: { course: Course; why: string }[] } {
  const s = args.settings;
  const view = buildView(args);
  const load = new Map(view.teachers.map((t) => [t.teacher.id, t.total]));
  const count = new Map(view.teachers.map((t) => [t.teacher.id, t.assigned.length]));
  const todo = view.courses
    .filter((c) => !c.covered)
    .sort((a, b) => a.candidates.length - b.candidates.length || b.load - a.load);
  const proposals: Proposal[] = [];
  const leftOver: { course: Course; why: string }[] = [];

  for (const cv of todo) {
    if (!cv.candidates.length) {
      leftOver.push({ course: cv.course, why: 'Nobody chose this course' });
      continue;
    }
    const ranked = cv.candidates
      .filter((c) => !/leave/i.test(c.teacher.status))
      .map((c) => {
        const cur = load.get(c.teacher.id) ?? 0;
        const add = courseLoad(cv.course, c.part, s).load;
        const fresh = scoreCandidate(c.teacher, cv.course, c.priority, cur, s);
        const fits = cur + add <= loadCap(c.teacher, s) + 1e-9;
        const underCount = !s.maxCoursesPerTeacher || (count.get(c.teacher.id) ?? 0) < s.maxCoursesPerTeacher;
        return { ...fresh, part: c.part, add, cur, fits: fits && underCount, why: !fits ? 'over load limit' : !underCount ? 'course limit reached' : '' };
      })
      .sort((a, b) => b.score - a.score);
    const best = ranked.find((r) => r.fits);
    if (!best) {
      leftOver.push({
        course: cv.course,
        why: ranked.length
          ? `Everyone who chose it is full (${ranked.map((r) => `${r.teacher.name}: ${r.why}`).join(', ')})`
          : `Chosen only by teachers on leave (${cv.candidates.map((c) => c.teacher.name).join(', ')})`,
      });
      continue;
    }
    load.set(best.teacher.id, r2(best.cur + best.add));
    count.set(best.teacher.id, (count.get(best.teacher.id) ?? 0) + 1);
    proposals.push({
      course: cv.course,
      teacher: best.teacher,
      part: best.part,
      score: best.score,
      reasons: best.reasons,
      loadAfter: r2(best.cur + best.add),
      others: ranked.filter((r) => r !== best).map((r) => ({ name: r.teacher.name, score: r.score, why: r.fits ? `${ordinal(r.priority)} choice` : r.why })),
    });
  }
  return { proposals, leftOver };
}
