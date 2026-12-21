import crypto from 'node:crypto';
import { bad, fail, HttpError, ok, readJson } from '@/lib/http';
import { clean, int } from '@/lib/normalize';
import { findOrCreateTeacher, getSettings, listCourses, listTeachers } from '@/lib/repo';
import { asPart, getProfile, insertChoices, listAllocations, listChoices, saveOwnProfile } from '@/lib/allocRepo';
import { latestChoices } from '@/lib/allocation';
import {
  checkPin,
  clientInfo,
  FAIL_WINDOW_MIN,
  insertSubmission,
  listSubmissions,
  logEvent,
  MAX_FAILS,
  PIN_RE,
  pinState,
  recentFails,
  sendCount,
  setPin,
} from '@/lib/pinLock';

export const dynamic = 'force-dynamic';

/**
 * Course selection for teachers.
 *  GET                → round settings, teacher names and the courses on offer
 *  GET ?teacherId=…   → whether that name has a PIN, how many sends are left, profile; NO choices without the PIN
 *  POST register      → add a missing name
 *  POST unlock        → check the PIN and return the teacher's saved choices
 *  POST submit        → save choices: first time sets a 4-digit PIN; later the PIN is needed, or the set is sent as a
 *                       request (without PIN) that waits for the admin to confirm
 */
export async function GET(req: Request) {
  try {
    const s = await getSettings();
    const a = s.allocation;
    const id = int(new URL(req.url).searchParams.get('teacherId'), 1, 1e9);
    if (id) {
      const t = await getProfile(id);
      if (!t || !t.active) throw new HttpError(404, 'Teacher not found');
      const sends = await sendCount(id, a);
      const courses = await listCourses({ academicYear: a.academicYear, semester: a.semester });
      const given = a.published ? (await listAllocations(courses.map((c) => c.id))).filter((x) => x.teacher_id === id) : [];
      return ok({
        pinSet: t.pin_set,
        sends,
        maxSends: a.maxSubmissions,
        profile: { degree: t.degree, experience: t.experience, specialization: t.specialization, past_courses: t.past_courses },
        allocated: given,
      });
    }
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

/** Checks a PIN, counting wrong tries; throws a friendly error when wrong or blocked. */
async function verifyPin(teacherId: number, pin: string, who: { device: string; ip: string }) {
  if ((await recentFails(teacherId)) >= MAX_FAILS) {
    await logEvent(teacherId, 'blocked', 'too many wrong PINs', who);
    throw new HttpError(429, `Too many wrong PINs. Wait ${FAIL_WINDOW_MIN} minutes, or use "I forgot my PIN".`);
  }
  const st = await pinState(teacherId);
  if (!checkPin(clean(pin), st?.pin_hash ?? null)) {
    await logEvent(teacherId, 'pin_fail', 'wrong PIN', who);
    const left = MAX_FAILS - (await recentFails(teacherId));
    throw new HttpError(403, left > 0 ? `Wrong PIN. ${left} tr${left === 1 ? 'y' : 'ies'} left.` : `Wrong PIN. Wait ${FAIL_WINDOW_MIN} minutes.`);
  }
}

export async function POST(req: Request) {
  try {
    const b = await readJson<any>(req);
    const s = await getSettings();
    const a = s.allocation;
    if (!s.modules.allocation) bad('Course selection is switched off.');
    const who = clientInfo(req, b.device);

    if (b.action === 'register') {
      if (!a.open) bad('Course selection is closed.');
      const name = clean(b.name).slice(0, 80);
      if (name.length < 3) bad('Please write your full name.');
      const dept = clean(b.department);
      if (!s.departments.some((d) => d.code === dept)) bad('Please choose your department.');
      const t = await findOrCreateTeacher(name, dept, 'teacher');
      if (!t.active) bad('This name is hidden by the admin. Please contact them.');
      await logEvent(t.id, 'register', `name added from the course-selection page`, who);
      return ok({ teacher: { id: t.id, name: t.name, department: t.department } });
    }

    const id = int(b.teacherId, 1, 1e9);
    const t = id ? await getProfile(id) : null;
    if (!t || !t.active) throw new HttpError(404, 'Teacher not found. Reload the page and pick your name again.');

    if (b.action === 'unlock') {
      if (!t.pin_set) bad('No PIN has been set for this name yet.');
      await verifyPin(t.id, String(b.pin ?? ''), who);
      const mine = await listChoices(a, t.id);
      const subs = (await listSubmissions(a)).filter((x) => x.teacher_id === t.id);
      return ok({ choices: latestChoices(mine, subs) });
    }

    if (b.action !== 'submit') bad('Unknown action');
    if (!a.open) bad('Course selection is closed. Contact the department if you need a change.');

    const sends = await sendCount(t.id, a);
    if (sends >= a.maxSubmissions) {
      await logEvent(t.id, 'blocked', `limit of ${a.maxSubmissions} sends reached`, who);
      throw new HttpError(
        409,
        `This name has already been sent ${sends} times, so it can't be changed here. Please write in the department's Telegram group or tell the department head — they will help you.`,
      );
    }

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

    let kind: 'pin' | 'request' = 'pin';
    let status: 'active' | 'pending' = 'active';
    let event = 'submit';
    if (!t.pin_set) {
      // First send: the teacher creates their PIN.
      const pin = clean(b.newPin);
      if (!PIN_RE.test(pin)) bad('Create a 4-digit PIN (numbers only) to protect your choices.');
      await setPin(t.id, pin);
      event = 'first_pin';
    } else if (b.request) {
      // Forgot the PIN, or someone else used this name: saved for the admin to confirm; the PIN lock is not changed.
      kind = 'request';
      status = 'pending';
      event = 'request';
    } else {
      await verifyPin(t.id, String(b.pin ?? ''), who);
      const mineSubs = (await listSubmissions(a)).filter((x) => x.teacher_id === t.id);
      event = mineSubs.length ? 'edit' : 'submit';
      // Once the department has confirmed a set, a later change also waits for their confirmation.
      if (mineSubs.some((x) => x.status === 'accepted')) {
        status = 'pending';
        event = 'edit_after_confirm';
      }
    }

    const subId = crypto.randomUUID();
    await insertSubmission({
      id: subId,
      teacher_id: t.id,
      academic_year: a.academicYear,
      semester: a.semester,
      kind,
      status,
      device: who.device,
      ip: who.ip,
      user_agent: who.ua,
      contact: clean(b.request?.contact).slice(0, 60),
      reason: clean(b.request?.reason).slice(0, 200),
    });
    // A request does not change the profile; only the PIN holder does.
    if (kind === 'pin' && b.profile) await saveOwnProfile(t.id, b.profile);
    await insertChoices(t.id, a, items, subId, who.device);
    const names = items.map((x: { courseId: number }) => courses.find((c) => c.id === x.courseId)?.name).join(' > ');
    await logEvent(t.id, event, `${items.length} choices: ${names}${kind === 'request' ? ` · reason: ${clean(b.request?.reason) || '–'}` : ''}`, who);
    return ok({ ok: true, saved: items.length, kind: status === 'pending' ? 'request' : kind, sendsLeft: Math.max(a.maxSubmissions - sends - 1, 0) });
  } catch (e) {
    return fail(e);
  }
}
