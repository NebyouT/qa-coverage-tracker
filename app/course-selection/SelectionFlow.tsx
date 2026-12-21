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

export default function SelectionFlow() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState('');
  const [teacher, setTeacher] = useState<PublicTeacher | null>(null);
  const [step, setStep] = useState<'name' | 'profile' | 'choose' | 'done'>('name');
  const [profile, setProfile] = useState<Profile>({ degree: '', experience: null, specialization: '', past_courses: '' });
  const [picks, setPicks] = useState<Pick[]>([]);
  const [allocated, setAllocated] = useState<Allocation[]>([]);
  const [sentBefore, setSentBefore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const b = await api<Boot>('/api/public/allocation');
      setBoot(b);
      const saved = store.get<number | null>('qa.allocTeacher', null) ?? store.get<number | null>('qa.teacher', null);
      const t = saved ? b.teachers.find((x) => x.id === saved) : undefined;
      if (t) setTeacher(t);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const loadMine = useCallback(async (t: PublicTeacher) => {
    try {
      const r = await api<{ profile: Profile; choices: CourseChoice[]; allocated: Allocation[] }>(`/api/public/allocation?teacherId=${t.id}`);
      setProfile(r.profile);
      setPicks(r.choices.map((c) => ({ courseId: c.course_id, part: c.part })));
      setSentBefore(r.choices.length ? r.choices[0].created_at : null);
      setAllocated(r.allocated);
      setStep('profile');
    } catch (e) {
      setError((e as Error).message);
      store.set('qa.allocTeacher', null);
      setTeacher(null);
      setStep('name');
    }
  }, []);
  useEffect(() => {
    if (teacher) loadMine(teacher);
  }, [teacher, loadMine]);

  if (error && !boot) return <Shell><ErrorBox error={error} onRetry={load} /></Shell>;
  if (!boot) return <Shell><Loading /></Shell>;
  const s = boot.settings;
  const round = s.round;
  const roundLabel = `${round.academicYear} · ${round.semester}`;
  if (!s.enabled) return <Shell><div className="alert info">Course selection is switched off.</div></Shell>;

  const courseById = new Map(boot.courses.map((c) => [c.id, c]));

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
    round.published && allocated.length ? (
      <div className="card stack">
        <h2>Courses given to you</h2>
        {allocated.map((a) => {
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

  if (!round.open) {
    return (
      <Shell round={roundLabel}>
        {header}
        {given}
        <div className="alert info">Course selection is closed. {picks.length ? `You sent ${picks.length} choice(s).` : ''}</div>
      </Shell>
    );
  }

  if (step === 'done') {
    return (
      <Shell round={roundLabel}>
        <div className="card stack" style={{ textAlign: 'center', padding: 28 }}>
          <div className="done-icon">✓</div>
          <h1>Choices sent</h1>
          <p className="muted">The department will allocate courses and you will see the result here.</p>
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
        <button className="btn block" onClick={() => setStep('choose')}>
          Change my choices
        </button>
      </Shell>
    );
  }

  if (step === 'profile' || step === 'name') {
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

  async function submit() {
    if (!teacher) return;
    setBusy(true);
    setSubmitError('');
    try {
      await api('/api/public/allocation', { action: 'submit', teacherId: teacher.id, profile, choices: picks, device: deviceId() });
      setSentBefore(new Date().toISOString());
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
      {given}
      {sentBefore && (
        <div className="alert info small">
          You sent choices on {new Date(sentBefore).toLocaleDateString('en-GB')}. Sending again saves a new set; the department sees the newest one.
        </div>
      )}
      <ChoiceList
        picks={picks}
        need={need}
        courseById={courseById}
        round={round}
        onChange={setPicks}
        totalLoad={totalLoad}
      />
      <CoursePicker
        courses={boot.courses}
        teacherDept={teacher.department}
        years={s.years}
        picked={new Set(picks.map((p) => p.courseId))}
        round={round}
        onAdd={(c) => setPicks([...picks, { courseId: c.id, part: 'all' }])}
      />
      {submitError && <div className="alert error">{submitError}</div>}
      <div className="sticky-bar">
        <div className="inner">
          <div className="grow small muted">
            {picks.length < need ? `Choose ${need - picks.length} more` : `${picks.length} choice${picks.length > 1 ? 's' : ''} · about ${totalLoad.toFixed(1)} h/week`}
          </div>
          <button className="btn primary lg" disabled={picks.length < Math.max(need, 1) || busy} onClick={submit}>
            {busy ? 'Sending…' : 'Send choices'}
          </button>
        </div>
      </div>
    </Shell>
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
