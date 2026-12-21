'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, deviceId, initials, store } from '@/lib/client';
import { courseLoad, ordinal, partLabel } from '@/lib/allocation';
import { classLabel } from '@/lib/normalize';
import type { Allocation, AllocationSettings, Course, CourseChoice, CoursePart, Department, PublicTeacher } from '@/lib/types';
import { ChoiceChips, ErrorBox, Loading, Seg, Stepper } from '@/components/ui';

type Boot = {
  settings: { enabled: boolean; round: AllocationSettings; departments: Department[]; years: number[]; schoolName: string };
  teachers: PublicTeacher[];
  courses: Course[];
};
type Profile = { degree: string; experience: number | null; specialization: string; past_courses: string };
type Pick = { courseId: number; part: CoursePart };

const DEGREES = ['BSc', 'MSc', 'PhD'];

type Mode = 'first' | 'pin' | 'request';
type State = { pinSet: boolean; sends: number; maxSends: number; profile: Profile; allocated: Allocation[] };
const REASONS = ['I forgot my PIN', 'Someone else sent choices with my name', 'Other'];

export default function SelectionFlow() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState('');
  const [teacher, setTeacher] = useState<PublicTeacher | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [step, setStep] = useState<'name' | 'pin' | 'request' | 'profile' | 'choose' | 'done' | 'blocked'>('name');
  const [mode, setMode] = useState<Mode>('first');
  const [pin, setPin] = useState('');
  const [request, setRequest] = useState({ reason: REASONS[0], contact: '' });
  const [profile, setProfile] = useState<Profile>({ degree: '', experience: null, specialization: '', past_courses: '' });
  const [picks, setPicks] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [creatingPin, setCreatingPin] = useState(false);
  const [result, setResult] = useState<{ kind: string; sendsLeft: number } | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const b = await api<Boot>('/api/public/allocation');
      setBoot(b);
      const saved = store.get<number | null>('qa.allocTeacher', null);
      const t = saved ? b.teachers.find((x) => x.id === saved) : undefined;
      if (t) setTeacher(t);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const loadState = useCallback(async (t: PublicTeacher) => {
    try {
      const r = await api<State>(`/api/public/allocation?teacherId=${t.id}`);
      setState(r);
      setProfile(r.profile);
      setPicks([]);
      setPin('');
      setSubmitError('');
      if (r.sends >= r.maxSends) setStep('blocked');
      else if (r.pinSet) setStep('pin');
      else {
        setMode('first');
        setStep('profile');
      }
    } catch (e) {
      setError((e as Error).message);
      store.set('qa.allocTeacher', null);
      setTeacher(null);
      setStep('name');
    }
  }, []);
  useEffect(() => {
    if (teacher) loadState(teacher);
  }, [teacher, loadState]);

  if (error && !boot) return <Shell><ErrorBox error={error} onRetry={load} /></Shell>;
  if (!boot) return <Shell><Loading /></Shell>;
  const s = boot.settings;
  const round = s.round;
  const roundLabel = `${round.academicYear} · ${round.semester}`;
  if (!s.enabled) return <Shell><div className="alert info">Course selection is switched off.</div></Shell>;
  const courseById = new Map(boot.courses.map((c) => [c.id, c]));
  const telegram = round.telegramLink ? (
    <a href={round.telegramLink} target="_blank" rel="noreferrer">
      the department&apos;s Telegram group
    </a>
  ) : (
    <>the department&apos;s Telegram group</>
  );

  if (!teacher) {
    return (
      <Shell round={roundLabel}>
        <PickName
          teachers={boot.teachers}
          departments={s.departments.map((d) => d.code)}
          open={round.open}
          onPick={(t) => {
            store.set('qa.allocTeacher', t.id);
            setTeacher(t);
          }}
        />
      </Shell>
    );
  }

  const header = (
    <div className="between">
      <div className="row">
        <span className="avatar">{initials(teacher.name)}</span>
        <div>
          <div className="bold">{teacher.name}</div>
          <button
            className="link-btn small"
            onClick={() => {
              store.set('qa.allocTeacher', null);
              setTeacher(null);
              setState(null);
              setStep('name');
            }}
          >
            Not you? Change
          </button>
        </div>
      </div>
      {round.deadline && <span className="badge warn">Deadline: {round.deadline}</span>}
    </div>
  );

  const given =
    round.published && state?.allocated.length ? (
      <div className="card stack">
        <h2>Courses given to you</h2>
        {state.allocated.map((a) => {
          const c = courseById.get(a.course_id);
          return c ? (
            <div key={a.id} className="between">
              <div>
                <div className="bold">{c.name}</div>
                <div className="small muted">
                  {classLabel(c)} · Year {c.year_of_study}
                  {a.part !== 'all' ? ` · ${partLabel(a.part)}` : ''}
                </div>
              </div>
              <span className={`badge ${a.status === 'final' ? 'ok' : 'info'}`}>{a.status === 'final' ? 'Final' : 'Draft'}</span>
            </div>
          ) : null;
        })}
      </div>
    ) : null;

  if (!state) return <Shell round={roundLabel}>{header}<Loading /></Shell>;

  if (!round.open) {
    return (
      <Shell round={roundLabel}>
        {header}
        {given}
        <div className="alert info">Course selection is closed. Contact the department if you need a change.</div>
      </Shell>
    );
  }

  // ---------- too many sends ----------
  if (step === 'blocked') {
    return (
      <Shell round={roundLabel}>
        {header}
        {given}
        <div className="card stack" style={{ padding: 24 }}>
          <h1>Choices can&apos;t be changed here</h1>
          <p>
            This name has already been sent <b>{state.sends}</b> times — the most allowed is {state.maxSends}. To change your courses, or if someone
            else sent choices with your name, please write in {telegram} or tell the department head. They will call you and fix it.
          </p>
        </div>
      </Shell>
    );
  }

  // ---------- PIN ----------
  if (step === 'pin') {
    return (
      <Shell round={roundLabel}>
        {header}
        {given}
        <div className="card stack" style={{ padding: 24 }}>
          <h1>Enter your PIN</h1>
          <p className="muted">Your choices are protected with the 4-digit PIN you created. Enter it to see or change them.</p>
          <PinInput value={pin} onChange={setPin} autoFocus />
          {submitError && <div className="alert error small">{submitError}</div>}
          <button
            className="btn primary lg block"
            disabled={pin.length !== 4 || busy}
            onClick={async () => {
              setBusy(true);
              setSubmitError('');
              try {
                const r = await api<{ choices: CourseChoice[] }>('/api/public/allocation', { action: 'unlock', teacherId: teacher.id, pin, device: deviceId() });
                setPicks(r.choices.map((c) => ({ courseId: c.course_id, part: c.part })));
                setMode('pin');
                setStep('profile');
              } catch (e) {
                setSubmitError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Checking…' : 'Open my choices'}
          </button>
          <button className="link-btn" onClick={() => setStep('request')}>
            I forgot my PIN / someone else used my name
          </button>
        </div>
      </Shell>
    );
  }

  // ---------- request without PIN ----------
  if (step === 'request') {
    const left = state.maxSends - state.sends;
    return (
      <Shell round={roundLabel}>
        {header}
        <div className="card stack" style={{ padding: 20 }}>
          <h1>Send a new choice without your PIN</h1>
          <p className="small">
            You can send your choices again. They will <b>not</b> replace the choices already saved for this name until the department confirms them.
            The department will <b>call you</b> to confirm which choices are yours. You can also tell the department head or write in {telegram}.
          </p>
          <p className="small muted">
            The PIN on this name stays the same. This name can be sent {left} more time{left === 1 ? '' : 's'}.
          </p>
          <div className="field">
            <span className="label">Why?</span>
            <ChoiceChips options={REASONS.map((r) => ({ value: r, label: r }))} value={request.reason} onChange={(v) => setRequest({ ...request, reason: v })} />
          </div>
          <label className="field">
            <span className="label">Phone number to call you (optional)</span>
            <input
              className="input"
              inputMode="tel"
              value={request.contact}
              placeholder="09…"
              onChange={(e) => setRequest({ ...request, contact: e.target.value })}
            />
          </label>
          <div className="row">
            <button className="btn" onClick={() => setStep('pin')}>
              Back
            </button>
            <button
              className="btn primary grow"
              onClick={() => {
                setMode('request');
                setPicks([]);
                setStep('choose');
              }}
            >
              Continue to course choices
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  // ---------- done ----------
  if (step === 'done') {
    return (
      <Shell round={roundLabel}>
        <div className="card stack" style={{ textAlign: 'center', padding: 28 }}>
          <div className="done-icon">✓</div>
          {result?.kind === 'request' ? (
            <>
              <h1>Sent for confirmation</h1>
              <p className="muted">
                The department will call you to confirm which choices are yours before they count. You can also tell the department head or write in{' '}
                {telegram}.
              </p>
            </>
          ) : (
            <>
              <h1>Choices saved</h1>
              <p className="muted">Keep your PIN — you need it to change your choices. The department will allocate courses and you will see the result here.</p>
            </>
          )}
          {result && <p className="small muted">This name can be sent {result.sendsLeft} more time{result.sendsLeft === 1 ? '' : 's'}.</p>}
        </div>
        <div className="stack">
          {picks.map((p, i) => (
            <div key={p.courseId} className="card tight between">
              <span className="bold">
                {ordinal(i + 1)} · {courseById.get(p.courseId)?.name}
              </span>
              <span className="small muted">{partLabel(p.part)}</span>
            </div>
          ))}
        </div>
        <button className="btn block" onClick={() => loadState(teacher)}>
          Back
        </button>
      </Shell>
    );
  }

  // ---------- profile ----------
  if (step === 'profile') {
    return (
      <Shell round={roundLabel}>
        {header}
        {given}
        <div>
          <h1>About you</h1>
          <p className="muted">This helps the department match courses to experience. Change it if anything is wrong.</p>
        </div>
        <div className="field">
          <span className="label">Highest degree</span>
          <ChoiceChips options={DEGREES.map((d) => ({ value: d, label: d }))} value={profile.degree || null} onChange={(v) => setProfile({ ...profile, degree: v })} />
        </div>
        <div className="between">
          <span className="label">Years of teaching experience</span>
          <Stepper value={profile.experience} min={0} max={60} onChange={(v) => setProfile({ ...profile, experience: v })} label="Years of experience" />
        </div>
        <label className="field">
          <span className="label">Field of study / specialization</span>
          <input className="input" value={profile.specialization} placeholder="e.g. Software Engineering, Networking" onChange={(e) => setProfile({ ...profile, specialization: e.target.value })} />
        </label>
        <PastCourses value={profile.past_courses} courses={boot.courses} onChange={(v) => setProfile({ ...profile, past_courses: v })} />
        <div className="sticky-bar">
          <div className="inner">
            <button className="btn primary lg block" onClick={() => setStep('choose')}>
              Continue to course choices
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  // ---------- choose ----------
  const need = Math.min(round.minChoices, boot.courses.length);
  const totalLoad = picks.reduce((n, p) => n + (courseById.get(p.courseId) ? courseLoad(courseById.get(p.courseId)!, p.part, round).load : 0), 0);
  const left = state.maxSends - state.sends;

  async function send(newPin?: string) {
    if (!teacher) return;
    setBusy(true);
    setSubmitError('');
    try {
      const body: Record<string, unknown> = { action: 'submit', teacherId: teacher.id, choices: picks, device: deviceId() };
      if (mode === 'first') {
        body.newPin = newPin;
        body.profile = profile;
      } else if (mode === 'pin') {
        body.pin = pin;
        body.profile = profile;
      } else body.request = request;
      const r = await api<{ kind: string; sendsLeft: number }>('/api/public/allocation', body);
      setResult(r);
      setCreatingPin(false);
      setStep('done');
      window.scrollTo({ top: 0 });
    } catch (e) {
      setSubmitError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell round={roundLabel}>
      {header}
      {mode === 'request' && <div className="alert warn small">Sending without your PIN: the department will call you to confirm before these choices count.</div>}
      <ChoiceList picks={picks} need={need} courseById={courseById} round={round} onChange={setPicks} totalLoad={totalLoad} />
      <CoursePicker
        courses={boot.courses}
        teacherDept={teacher.department}
        years={s.years}
        picked={new Set(picks.map((p) => p.courseId))}
        round={round}
        onAdd={(c) => setPicks([...picks, { courseId: c.id, part: 'all' }])}
      />
      {submitError && !creatingPin && <div className="alert error">{submitError}</div>}
      <div className="sticky-bar">
        <div className="inner">
          <div className="grow small muted">
            {picks.length < need ? `Choose ${need - picks.length} more` : `${picks.length} choices · ≈ ${totalLoad.toFixed(1)} h`}
            <div className="tiny">
              {left} send{left === 1 ? '' : 's'} left for this name
            </div>
          </div>
          <button
            className="btn primary lg"
            disabled={picks.length < Math.max(need, 1) || busy}
            onClick={() => (mode === 'first' ? setCreatingPin(true) : send())}
          >
            {busy ? 'Sending…' : 'Send choices'}
          </button>
        </div>
      </div>
      <CreatePin open={creatingPin} busy={busy} error={submitError} onCancel={() => setCreatingPin(false)} onDone={(p) => send(p)} />
    </Shell>
  );
}

function PinInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <input
      className="input"
      type="password"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={4}
      autoFocus={autoFocus}
      value={value}
      placeholder="••••"
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
      style={{ fontSize: '2rem', letterSpacing: '0.6em', textAlign: 'center', minHeight: 64 }}
      aria-label="4-digit PIN"
    />
  );
}

function CreatePin({ open, busy, error, onCancel, onDone }: { open: boolean; busy: boolean; error: string; onCancel: () => void; onDone: (pin: string) => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  useEffect(() => {
    if (open) {
      setA('');
      setB('');
    }
  }, [open]);
  if (!open) return null;
  const mismatch = a.length === 4 && b.length === 4 && a !== b;
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal stack" role="dialog" aria-modal="true">
        <h2>Create your 4-digit PIN</h2>
        <p className="small muted">
          Choose 4 numbers you will remember. You need this PIN to change your choices later, so nobody else can change them. Don&apos;t share it.
        </p>
        <span className="label">PIN</span>
        <PinInput value={a} onChange={setA} autoFocus />
        <span className="label">Type it again</span>
        <PinInput value={b} onChange={setB} />
        {mismatch && <div className="alert error small">The two PINs are different.</div>}
        {error && <div className="alert error small">{error}</div>}
        <div className="row">
          <button className="btn" onClick={onCancel}>
            Back
          </button>
          <button className="btn primary grow" disabled={a.length !== 4 || a !== b || busy} onClick={() => onDone(a)}>
            {busy ? 'Saving…' : 'Save PIN and send'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Shell({ children, round }: { children: React.ReactNode; round?: string }) {
  return (
    <main className="wrap">
      <div className="topbar">
        <Link href="/" className="brand" style={{ textDecoration: 'none', color: 'inherit' }}>
          <span className="logo">QA</span>
          <span>Course selection</span>
        </Link>
        {round && <span className="pill">{round}</span>}
      </div>
      <div className="stack-lg">{children}</div>
    </main>
  );
}

function PickName({
  teachers,
  departments,
  open,
  onPick,
}: {
  teachers: PublicTeacher[];
  departments: string[];
  open: boolean;
  onPick: (t: PublicTeacher) => void;
}) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [dept, setDept] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const term = q.trim().toLowerCase();
  const list = teachers.filter((t) => t.name.toLowerCase().includes(term));
  if (adding) {
    return (
      <div className="stack">
        <h1>Add your name</h1>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Full name" autoFocus />
        <div className="field">
          <span className="label">Your department</span>
          <ChoiceChips options={departments.map((d) => ({ value: d, label: d }))} value={dept} onChange={setDept} />
        </div>
        {err && <div className="alert error">{err}</div>}
        <div className="row">
          <button className="btn" onClick={() => setAdding(false)}>
            Back
          </button>
          <button
            className="btn primary grow"
            disabled={q.trim().length < 3 || !dept}
            onClick={async () => {
              try {
                const r = await api<{ teacher: PublicTeacher }>('/api/public/allocation', { action: 'register', name: q.trim(), department: dept });
                onPick(r.teacher);
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="stack">
      <div>
        <h1>Choose the courses you want to teach</h1>
        <p className="muted">Find your name, then rank your choices: 1st, 2nd, 3rd and more.</p>
      </div>
      <input className="input" placeholder="Search your name…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="stack" style={{ gap: 8 }}>
        {list.map((t) => (
          <button key={t.id} className="list-btn" onClick={() => onPick(t)}>
            <span className="avatar">{initials(t.name)}</span>
            <span className="grow">
              <span className="bold">{t.name}</span>
              <br />
              <span className="small muted">{t.department}</span>
            </span>
            <span className="faint">›</span>
          </button>
        ))}
        {open && (
          <button className="list-btn" style={{ borderStyle: 'dashed' }} onClick={() => setAdding(true)}>
            <span className="avatar">＋</span>
            <span className="grow">
              <span className="bold">My name isn&apos;t listed</span>
              <br />
              <span className="small muted">Add it — {q.trim() ? `“${q.trim()}”` : 'takes a few seconds'}</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

function PastCourses({ value, courses, onChange }: { value: string; courses: Course[]; onChange: (v: string) => void }) {
  const list = value.split('\n').map((x) => x.trim()).filter(Boolean);
  const [q, setQ] = useState('');
  const names = useMemo(() => [...new Set(courses.map((c) => c.name))].sort(), [courses]);
  const term = q.trim().toLowerCase();
  const matches = term ? names.filter((n) => n.toLowerCase().includes(term) && !list.includes(n)).slice(0, 6) : [];
  const add = (n: string) => {
    if (n.trim() && !list.includes(n.trim())) onChange([...list, n.trim()].join('\n'));
    setQ('');
  };
  return (
    <div className="field">
      <span className="label">Courses you have taught before (optional)</span>
      {list.length > 0 && (
        <div className="chips">
          {list.map((n) => (
            <button key={n} type="button" className="chip soft on" onClick={() => onChange(list.filter((x) => x !== n).join('\n'))}>
              {n} ✕
            </button>
          ))}
        </div>
      )}
      <input className="input" placeholder="Type a course name…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add(q)} />
      {matches.map((n) => (
        <button key={n} type="button" className="list-btn" style={{ minHeight: 44, padding: 10 }} onClick={() => add(n)}>
          <span className="grow small">{n}</span>
          <span className="pill">Add</span>
        </button>
      ))}
      {term && !names.some((n) => n.toLowerCase() === term) && (
        <button type="button" className="list-btn" style={{ minHeight: 44, padding: 10, borderStyle: 'dashed' }} onClick={() => add(q)}>
          <span className="grow small">Other: “{q.trim()}”</span>
          <span className="pill">Add</span>
        </button>
      )}
    </div>
  );
}

function ChoiceList({
  picks,
  need,
  courseById,
  round,
  onChange,
  totalLoad,
}: {
  picks: Pick[];
  need: number;
  courseById: Map<number, Course>;
  round: AllocationSettings;
  onChange: (p: Pick[]) => void;
  totalLoad: number;
}) {
  const move = (i: number, d: number) => {
    const next = [...picks];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const slots = Math.max(need, picks.length);
  return (
    <div className="card stack">
      <div className="between">
        <h2>Your choices</h2>
        <span className="small muted">
          ≈ {totalLoad.toFixed(1)} h/week (standard {round.standardLoad})
        </span>
      </div>
      {Array.from({ length: slots }, (_, i) => {
        const p = picks[i];
        const c = p ? courseById.get(p.courseId) : undefined;
        if (!p || !c)
          return (
            <div key={`empty${i}`} className="card tight" style={{ borderStyle: 'dashed', boxShadow: 'none' }}>
              <span className="muted small">
                <b>{ordinal(i + 1)} choice</b> — tap a course below
              </span>
            </div>
          );
        const l = courseLoad(c, p.part, round);
        return (
          <div key={p.courseId} className="card tight stack" style={{ gap: 8 }}>
            <div className="between" style={{ flexWrap: 'nowrap' }}>
              <div className="grow">
                <span className="badge info">{ordinal(i + 1)}</span> <span className="bold">{c.name}</span>
                <div className="small muted">
                  {classLabel(c)} · Year {c.year_of_study} · {l.load.toFixed(2)} h
                </div>
              </div>
              <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <button className="btn xs" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  ▲
                </button>
                <button className="btn xs" aria-label="Move down" disabled={i === picks.length - 1} onClick={() => move(i, 1)}>
                  ▼
                </button>
                <button className="btn xs danger" aria-label="Remove" onClick={() => onChange(picks.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </div>
            </div>
            {(c.lab_hours ?? 0) > 0 && (
              <Seg
                options={[
                  { value: 'all' as CoursePart, label: 'Lecture + lab' },
                  { value: 'lecture' as CoursePart, label: 'Lecture only' },
                  { value: 'lab' as CoursePart, label: 'Lab only' },
                ]}
                value={p.part}
                onChange={(v) => onChange(picks.map((x, j) => (j === i ? { ...x, part: v } : x)))}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function CoursePicker({
  courses,
  teacherDept,
  years,
  picked,
  round,
  onAdd,
}: {
  courses: Course[];
  teacherDept: string;
  years: number[];
  picked: Set<number>;
  round: AllocationSettings;
  onAdd: (c: Course) => void;
}) {
  const depts = [...new Set(courses.map((c) => c.department))].sort();
  const [q, setQ] = useState('');
  const [dept, setDept] = useState(depts.includes(teacherDept) ? teacherDept : 'All');
  const [year, setYear] = useState<number | 'All'>('All');
  const term = q.trim().toLowerCase();
  const list = courses
    .filter((c) => !picked.has(c.id))
    .filter((c) => term || dept === 'All' || c.department === dept)
    .filter((c) => year === 'All' || c.year_of_study === year)
    .filter((c) => !term || `${c.name} ${c.code} ${classLabel(c)}`.toLowerCase().includes(term))
    .sort((a, b) => a.year_of_study - b.year_of_study || a.name.localeCompare(b.name));
  return (
    <div className="stack">
      <h2>Courses on offer</h2>
      <input className="input" placeholder="Search course name or code…" value={q} onChange={(e) => setQ(e.target.value)} />
      {depts.length > 1 && <ChoiceChips options={['All', ...depts].map((d) => ({ value: d, label: d }))} value={dept} onChange={setDept} />}
      <ChoiceChips
        options={[{ value: 'All' as number | 'All', label: 'All years' }, ...years.map((y) => ({ value: y as number | 'All', label: `Year ${y}` }))]}
        value={year}
        onChange={setYear}
      />
      <div className="stack" style={{ gap: 8 }}>
        {list.map((c) => (
          <button key={c.id} className="list-btn" onClick={() => onAdd(c)}>
            <span className="grow">
              <span className="bold">{c.name}</span>
              {c.code && <span className="muted"> · {c.code}</span>}
              <br />
              <span className="small muted">
                {classLabel(c)} · Year {c.year_of_study}
                {c.curriculum_semester ? ` · Sem ${c.curriculum_semester}` : ''}
                {c.crhr ? ` · ${c.crhr} CrHr` : ''}
                {c.lab_hours ? ` · lab ${c.lab_hours}h×${c.lab_sections ?? 1}` : ''} · {courseLoad(c, 'all', round).load.toFixed(2)} h
              </span>
            </span>
            <span className="pill">Add</span>
          </button>
        ))}
        {!list.length && <div className="small muted">No course matches.</div>}
      </div>
    </div>
  );
}
