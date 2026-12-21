import 'server-only';
import crypto from 'node:crypto';
import { query } from './db';
import { clean } from './normalize';
import type { ChoiceEvent, ChoiceSubmission } from './types';

/**
 * PIN lock for course selection.
 * - A teacher sets a 4-digit PIN with their first choices; it is stored as a salted scrypt hash, never in plain text.
 * - Changing choices later needs the PIN. 5 wrong PINs within 15 minutes block further tries for that name for a while.
 * - Without the PIN, a "resubmission request" can be sent: it is saved as pending and never replaces the PIN-confirmed
 *   choices until the admin accepts it. The PIN itself is not changed by a request.
 * - Each name may send at most N times per round (Settings, default 3); the admin can allow more or reset the PIN.
 * Everything is written to choice_events, which the admin reads.
 */

export const PIN_RE = /^\d{4}$/;
export const MAX_FAILS = 5;
export const FAIL_WINDOW_MIN = 15;

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function checkPin(pin: string, stored: string | null): boolean {
  if (!stored || !PIN_RE.test(pin)) return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(crypto.scryptSync(pin, salt, 32).toString('hex'));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Who is sending: device id from the page, IP and browser. */
export function clientInfo(req: Request, device: unknown) {
  const ip = clean(req.headers.get('x-forwarded-for')?.split(',')[0] ?? req.headers.get('x-real-ip') ?? '').slice(0, 64);
  return { device: clean(device).slice(0, 64), ip, ua: clean(req.headers.get('user-agent')).slice(0, 200) };
}

export async function logEvent(teacherId: number | null, kind: string, detail: string, who: { device?: string; ip?: string } = {}) {
  await query(`insert into choice_events (teacher_id, kind, detail, device, ip) values ($1, $2, $3, $4, $5)`, [
    teacherId,
    kind,
    detail.slice(0, 500),
    who.device ?? '',
    who.ip ?? '',
  ]);
}

export async function pinState(teacherId: number) {
  const rows = await query<{ pin_hash: string | null; pin_set_at: unknown; limit_reset_at: unknown }>(
    `select pin_hash, pin_set_at, limit_reset_at from teachers where id = $1`,
    [teacherId],
  );
  return rows[0] ?? null;
}

export async function setPin(teacherId: number, pin: string) {
  await query(`update teachers set pin_hash = $2, pin_set_at = now() where id = $1`, [teacherId, hashPin(pin)]);
}

export async function recentFails(teacherId: number) {
  const rows = await query<{ n: number }>(
    `select count(*)::int as n from choice_events where teacher_id = $1 and kind = 'pin_fail' and created_at > now() - ($2 || ' minutes')::interval`,
    [teacherId, String(FAIL_WINDOW_MIN)],
  );
  return rows[0]?.n ?? 0;
}

/** Sends counted against the limit: this round, since the admin last allowed more. Rejected ones still count. */
export async function sendCount(teacherId: number, round: { academicYear: string; semester: string }) {
  const rows = await query<{ n: number }>(
    `select count(*)::int as n from choice_submissions s join teachers t on t.id = s.teacher_id
     where s.teacher_id = $1 and s.academic_year = $2 and s.semester = $3 and s.kind <> 'admin'
       and s.created_at > coalesce(t.limit_reset_at, 'epoch'::timestamptz)`,
    [teacherId, round.academicYear, round.semester],
  );
  return rows[0]?.n ?? 0;
}

export async function insertSubmission(s: Omit<ChoiceSubmission, 'created_at'>) {
  await query(
    `insert into choice_submissions (id, teacher_id, academic_year, semester, kind, status, device, ip, user_agent, contact, reason)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [s.id, s.teacher_id, s.academic_year, s.semester, s.kind, s.status, s.device, s.ip, s.user_agent, s.contact, s.reason],
  );
}

export async function listSubmissions(round: { academicYear: string; semester: string }): Promise<ChoiceSubmission[]> {
  const rows = await query(`select * from choice_submissions where academic_year = $1 and semester = $2 order by created_at`, [
    round.academicYear,
    round.semester,
  ]);
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at) }) as ChoiceSubmission);
}

export async function listEvents(limit = 400): Promise<ChoiceEvent[]> {
  const rows = await query(`select * from choice_events order by created_at desc limit $1`, [limit]);
  return rows.map((r) => ({ ...r, created_at: iso(r.created_at) }) as ChoiceEvent);
}
