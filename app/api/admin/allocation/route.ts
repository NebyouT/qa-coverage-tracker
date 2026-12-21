import { query } from '@/lib/db';
import { bad, fail, ok, readJson, requireAdmin } from '@/lib/http';
import { clean, int, num } from '@/lib/normalize';
import { findOrCreateTeacher, getSettings, linkTeacher, listCourses, saveSettings } from '@/lib/repo';
import { asPart, assign, listAllocations, listChoices, listProfiles, saveProfile } from '@/lib/allocRepo';
import { DEFAULT_ALLOCATION } from '@/lib/defaults';
import { listEvents, listSubmissions, logEvent } from '@/lib/pinLock';

export const dynamic = 'force-dynamic';

/** All data for the allocation round shown in the admin. */
export async function GET() {
  try {
    await requireAdmin();
    const settings = await getSettings();
    const a = settings.allocation;
    const courses = await listCourses({ academicYear: a.academicYear, semester: a.semester });
    const [teachers, choices, allocations, submissions, events] = await Promise.all([
      listProfiles(),
      listChoices(a),
      listAllocations(courses.map((c) => c.id)),
      listSubmissions(a),
      listEvents(),
    ]);
    return ok({ settings, teachers, courses, choices, allocations, submissions, events });
  } catch (e) {
    return fail(e);
  }
}

const roundCourseIds = async (a: { academicYear: string; semester: string }) =>
  (await listCourses({ academicYear: a.academicYear, semester: a.semester })).map((c) => c.id);

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const b = await readJson<any>(req);
    const settings = await getSettings();
    const a = settings.allocation;

    switch (b.action) {
      case 'saveSettings': {
        const n = { ...DEFAULT_ALLOCATION, ...a, ...(b.allocation ?? {}) };
        n.academicYear = clean(n.academicYear) || a.academicYear;
        n.semester = clean(n.semester) || a.semester;
        n.standardLoad = Math.max(num(n.standardLoad) ?? 12, 0);
        n.maxOverload = Math.max(num(n.maxOverload) ?? 6, 0);
        n.labFactor = Math.max(num(n.labFactor) ?? 0.67, 0);
        n.tutFactor = Math.max(num(n.tutFactor) ?? 0.67, 0);
        n.minChoices = int(n.minChoices, 1, 10) ?? 3;
        n.maxCoursesPerTeacher = int(n.maxCoursesPerTeacher, 0, 20) ?? 0;
        n.maxSubmissions = int(n.maxSubmissions, 1, 20) ?? 3;
        n.telegramLink = clean(n.telegramLink).slice(0, 200);
        n.open = !!n.open;
        n.published = !!n.published;
        n.deadline = clean(n.deadline).slice(0, 40);
        settings.allocation = n;
        if (b.modules) settings.modules = { qa: b.modules.qa !== false, allocation: b.modules.allocation !== false };
        return ok({ settings: await saveSettings(settings) });
      }
      case 'addTeacher': {
        const name = clean(b.teacher?.name).slice(0, 80);
        if (name.length < 2) bad('Name is required.');
        const t = await findOrCreateTeacher(name, clean(b.teacher?.department), 'admin');
        await saveProfile(t.id, { ...b.teacher, name: t.name, active: true });
        return ok({ id: t.id });
      }
      case 'saveProfile': {
        const id = int(b.teacher?.id, 1, 1e9);
        if (!id) bad('Teacher not found');
        if (clean(b.teacher.name).length < 2) bad('Name is required.');
        await saveProfile(id, b.teacher);
        return ok({ ok: true });
      }
      case 'assign': {
        const courseId = int(b.courseId, 1, 1e9);
        const teacherId = int(b.teacherId, 1, 1e9);
        if (!courseId || !teacherId) bad('Choose a course and a teacher.');
        await assign(courseId, teacherId, asPart(b.part), 'manual');
        return ok({ ok: true });
      }
      case 'unassign': {
        await query(`delete from allocations where id = $1`, [int(b.id, 1, 1e9)]);
        return ok({ ok: true });
      }
      case 'applyProposals': {
        const items: any[] = Array.isArray(b.items) ? b.items.slice(0, 500) : [];
        for (const it of items) {
          const c = int(it.courseId, 1, 1e9);
          const t = int(it.teacherId, 1, 1e9);
          if (c && t) await assign(c, t, asPart(it.part), 'auto');
        }
        return ok({ applied: items.length });
      }
      case 'clearDrafts': {
        const ids = await roundCourseIds(a);
        const rows = ids.length ? await query(`delete from allocations where status = 'draft' and course_id = any($1::int[]) returning id`, [ids]) : [];
        return ok({ removed: rows.length });
      }
      case 'finalize': {
        // Final allocation: mark it final and make each course's teacher list match it, so QA reporting shows these teachers.
        const ids = await roundCourseIds(a);
        if (!ids.length) bad('No courses in this round.');
        await query(`update allocations set status = 'final' where course_id = any($1::int[])`, [ids]);
        const allocs = await listAllocations(ids);
        const withAlloc = [...new Set(allocs.map((x) => x.course_id))];
        if (withAlloc.length) await query(`delete from teacher_courses where course_id = any($1::int[])`, [withAlloc]);
        for (const x of allocs) await linkTeacher(x.teacher_id, x.course_id);
        return ok({ finalized: allocs.length, courses: withAlloc.length });
      }
      case 'reopen': {
        const ids = await roundCourseIds(a);
        if (ids.length) await query(`update allocations set status = 'draft' where course_id = any($1::int[])`, [ids]);
        return ok({ ok: true });
      }
      case 'acceptSubmission':
      case 'rejectSubmission': {
        // The admin confirms which set is the teacher's (after calling them), or rejects a set.
        const sid = clean(b.id);
        const rows = await query<{ teacher_id: number }>(`select teacher_id from choice_submissions where id = $1`, [sid]);
        if (!rows[0]) bad('Submission not found');
        const accept = b.action === 'acceptSubmission';
        if (accept) {
          await query(
            `update choice_submissions set status = 'active' where teacher_id = $1 and academic_year = $2 and semester = $3 and status = 'accepted'`,
            [rows[0].teacher_id, a.academicYear, a.semester],
          );
        }
        await query(`update choice_submissions set status = $2 where id = $1`, [sid, accept ? 'accepted' : 'rejected']);
        await logEvent(rows[0].teacher_id, accept ? 'admin_accept' : 'admin_reject', `submission ${sid.slice(0, 8)}`);
        return ok({ ok: true });
      }
      case 'resetPin': {
        const id = int(b.teacherId, 1, 1e9);
        await query(`update teachers set pin_hash = null, pin_set_at = null where id = $1`, [id]);
        await logEvent(id, 'admin_reset_pin', 'PIN cleared by admin; the next send sets a new PIN');
        return ok({ ok: true });
      }
      case 'allowMore': {
        const id = int(b.teacherId, 1, 1e9);
        await query(`update teachers set limit_reset_at = now() where id = $1`, [id]);
        await logEvent(id, 'admin_reset_limit', 'admin allowed new sends');
        return ok({ ok: true });
      }
      case 'clearChoices': {
        const id = int(b.teacherId, 1, 1e9);
        await query(`delete from course_choices where teacher_id = $1 and academic_year = $2 and semester = $3`, [id, a.academicYear, a.semester]);
        return ok({ ok: true });
      }
      default:
        bad('Unknown action');
    }
  } catch (e) {
    return fail(e);
  }
}
