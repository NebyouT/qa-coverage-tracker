import crypto from 'node:crypto';
import { bad, fail, HttpError, ok, readJson } from '@/lib/http';
import { clean, int } from '@/lib/normalize';
import { findOrCreateTeacher, getSettings, listCourses } from '@/lib/repo';
import { asPart, getProfile, insertChoices, listAllocations, listChoices, saveOwnProfile } from '@/lib/allocRepo';
import { latestChoices } from '@/lib/allocation';

export const dynamic = 'force-dynamic';

/**
 * Course selection for teachers.
 *  GET                → round settings, teacher names and the courses on offer
 *  GET ?teacherId=…   → that teacher's profile, latest choices and (once published) the courses given to them
 *  POST register      → add a missing name
 *  POST submit        → save profile + ranked choices (a new set; earlier sets are kept)
 */
export async function GET(req: Request) {
  try {
    const s = await getSettings();
    const a = s.allocation;
    const id = int(new URL(req.url).searchParams.get('teacherId'), 1, 1e9);
    if (id) {
      const t = await getProfile(id);
      if (!t || !t.active) throw new HttpError(404, 'Teacher not found');
      const courses = await listCourses({ academicYear: a.academicYear, semester: a.semester });
      const choices = latestChoices(await listChoices(a, id));
      const given = a.published ? (await listAllocations(courses.map((c) => c.id))).filter((x) => x.teacher_id === id) : [];
      return ok({
        profile: { degree: t.degree, experience: t.experience, specialization: t.specialization, past_courses: t.past_courses },
        choices,
        allocated: given,
      });
    }
    const { listTeachers } = await import('@/lib/repo');
    const [teachers, courses] = await Promise.all([listTeachers(), listCourses({ academicYear: a.academicYear, semester: a.semester })]);
    return ok({
      settings: {
        enabled: s.modules.allocation,
        round: a,
        departments: s.departments,
        years: s.years,
        schoolName: s.schoolName,
      },
      teachers: teachers.filter((t) => t.active).map(({ id, name, department }) => ({ id, name, department })),
      courses,
    });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const b = await readJson<any>(req);
    const s = await getSettings();
    const a = s.allocation;
    if (!s.modules.allocation) bad('Course selection is switched off.');

    if (b.action === 'register') {
      if (!a.open) bad('Course selection is closed.');
      const name = clean(b.name).slice(0, 80);
      if (name.length < 3) bad('Please write your full name.');
      const dept = clean(b.department);
      if (!s.departments.some((d) => d.code === dept)) bad('Please choose your department.');
      const t = await findOrCreateTeacher(name, dept, 'teacher');
      if (!t.active) bad('This name is hidden by the admin. Please contact them.');
      return ok({ teacher: { id: t.id, name: t.name, department: t.department } });
    }

    if (b.action !== 'submit') bad('Unknown action');
    if (!a.open) bad('Course selection is closed. Contact the department if you need a change.');
    const id = int(b.teacherId, 1, 1e9);
    const t = id ? await getProfile(id) : null;
    if (!t || !t.active) throw new HttpError(404, 'Teacher not found. Reload the page and pick your name again.');

    const courses = await listCourses({ academicYear: a.academicYear, semester: a.semester });
    const valid = new Set(courses.map((c) => c.id));
    const seen = new Set<number>();
    const items = (Array.isArray(b.choices) ? b.choices : [])
      .slice(0, 15)
      .map((c: any) => ({ courseId: int(c.courseId, 1, 1e9) ?? 0, part: asPart(c.part), note: c.note }))
      .filter((c: { courseId: number }) => {
        if (!valid.has(c.courseId) || seen.has(c.courseId)) return false;
        seen.add(c.courseId);
        return true;
      });
    if (!items.length) bad('Choose at least one course.');

    if (b.profile) await saveOwnProfile(t.id, b.profile);
    await insertChoices(t.id, a, items, crypto.randomUUID(), clean(b.device).slice(0, 64));
    return ok({ ok: true, saved: items.length });
  } catch (e) {
    return fail(e);
  }
}
