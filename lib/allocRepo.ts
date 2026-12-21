import 'server-only';
import { query } from './db';
import { clean, int, num } from './normalize';
import type { Allocation, CourseChoice, CoursePart, TeacherProfile } from './types';

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));
const n0 = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export function mapProfile(r: any): TeacherProfile {
  return {
    id: r.id,
    name: r.name,
    department: r.department ?? '',
    active: !!r.active,
    source: r.source ?? 'admin',
    degree: r.degree ?? '',
    experience: r.experience === null || r.experience === undefined ? null : Number(r.experience),
    specialization: r.specialization ?? '',
    status: r.status || 'Active',
    past_courses: r.past_courses ?? '',
    research: n0(r.research),
    position_load: n0(r.position_load),
    hdp: n0(r.hdp),
    batch_advisor: n0(r.batch_advisor),
    project_advisor: n0(r.project_advisor),
    qa_committee: n0(r.qa_committee),
    max_load: r.max_load === null || r.max_load === undefined ? null : Number(r.max_load),
    notes: r.notes ?? '',
    rank: r.rank ?? '',
    std_load: r.std_load === null || r.std_load === undefined ? null : Number(r.std_load),
    other_load: n0(r.other_load),
    pin_set: !!r.pin_hash,
  };
}

export async function listProfiles(): Promise<TeacherProfile[]> {
  return (await query(`select * from teachers order by department, name`)).map(mapProfile);
}

export async function getProfile(id: number): Promise<TeacherProfile | null> {
  const rows = await query(`select * from teachers where id = $1`, [id]);
  return rows[0] ? mapProfile(rows[0]) : null;
}

export const PARTS: CoursePart[] = ['all', 'lecture', 'lab'];
export const asPart = (v: unknown): CoursePart => (PARTS.includes(v as CoursePart) ? (v as CoursePart) : 'all');

/** Profile fields a teacher may fill in themselves. */
export async function saveOwnProfile(id: number, p: any) {
  await query(
    `update teachers set degree = $2, experience = $3, specialization = $4, past_courses = $5 where id = $1`,
    [id, clean(p.degree).slice(0, 20), int(p.experience, 0, 60), clean(p.specialization).slice(0, 120), String(p.past_courses ?? '').slice(0, 4000)],
  );
}

/** Every profile field (admin). */
export async function saveProfile(id: number, p: any) {
  await query(
    `update teachers set name = $2, department = $3, active = $4, degree = $5, experience = $6, specialization = $7, status = $8,
       past_courses = $9, research = $10, position_load = $11, hdp = $12, batch_advisor = $13, project_advisor = $14,
       qa_committee = $15, max_load = $16, notes = $17, rank = $18, std_load = $19, other_load = $20 where id = $1`,
    [
      id,
      clean(p.name).slice(0, 80),
      clean(p.department),
      p.active !== false,
      clean(p.degree).slice(0, 20),
      int(p.experience, 0, 60),
      clean(p.specialization).slice(0, 120),
      clean(p.status) || 'Active',
      String(p.past_courses ?? '').slice(0, 4000),
      num(p.research) ?? 0,
      num(p.position_load) ?? 0,
      num(p.hdp) ?? 0,
      num(p.batch_advisor) ?? 0,
      num(p.project_advisor) ?? 0,
      num(p.qa_committee) ?? 0,
      num(p.max_load),
      String(p.notes ?? '').slice(0, 1000),
      clean(p.rank).slice(0, 60),
      num(p.std_load),
      num(p.other_load) ?? 0,
    ],
  );
  await query(`update teacher_reports set teacher_name = $2 where teacher_id = $1`, [id, clean(p.name).slice(0, 80)]);
}

export async function listChoices(round: { academicYear: string; semester: string }, teacherId?: number): Promise<CourseChoice[]> {
  const rows = await query(
    `select * from course_choices where academic_year = $1 and semester = $2 ${teacherId ? 'and teacher_id = $3' : ''} order by created_at, priority`,
    teacherId ? [round.academicYear, round.semester, teacherId] : [round.academicYear, round.semester],
  );
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at), part: asPart(r.part) }) as CourseChoice);
}

/** Saves a new set of choices. Earlier sets stay in the database; the newest one is used. */
export async function insertChoices(
  teacherId: number,
  round: { academicYear: string; semester: string },
  items: { courseId: number; part: CoursePart; note?: string }[],
  submission: string,
  device: string,
) {
  let p = 1;
  for (const it of items) {
    await query(
      `insert into course_choices (submission, teacher_id, course_id, priority, part, academic_year, semester, note, device)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [submission, teacherId, it.courseId, p++, it.part, round.academicYear, round.semester, clean(it.note).slice(0, 300), device],
    );
  }
}

export async function listAllocations(courseIds?: number[]): Promise<Allocation[]> {
  const rows = courseIds
    ? courseIds.length
      ? await query(`select * from allocations where course_id = any($1::int[]) order by created_at`, [courseIds])
      : []
    : await query(`select * from allocations order by created_at`);
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at), part: asPart(r.part) }) as Allocation);
}

export async function assign(courseId: number, teacherId: number, part: CoursePart, source: string) {
  // "Lecture + lab" replaces split parts of the same teacher; a part replaces that teacher's "all".
  if (part === 'all') await query(`delete from allocations where course_id = $1 and teacher_id = $2 and part <> 'all'`, [courseId, teacherId]);
  else await query(`delete from allocations where course_id = $1 and teacher_id = $2 and part = 'all'`, [courseId, teacherId]);
  await query(
    `insert into allocations (course_id, teacher_id, part, status, source) values ($1,$2,$3,'draft',$4)
     on conflict (course_id, teacher_id, part) do update set status = 'draft', source = excluded.source`,
    [courseId, teacherId, part, source],
  );
}
