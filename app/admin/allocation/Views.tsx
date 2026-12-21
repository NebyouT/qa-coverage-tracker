'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { courseLoad, ordinal, partLabel, taughtBefore, type CourseView, type TeacherView } from '@/lib/allocation';
import { fmtDate } from '@/lib/client';
import { classLabel } from '@/lib/normalize';
import type { CoursePart, TeacherProfile } from '@/lib/types';
import { Modal, Seg } from '@/components/ui';
import { useAlloc } from './AllocationApp';

const PRI_STYLE: Record<number, string> = { 1: 'ok', 2: 'info', 3: 'warn' };
export const PriBadge = ({ p }: { p: number }) => <span className={`badge ${PRI_STYLE[p] ?? 'neutral'}`}>{ordinal(p)}</span>;
const PART_OPTIONS = [
  { value: 'all' as CoursePart, label: 'Lecture + lab' },
  { value: 'lecture' as CoursePart, label: 'Lecture' },
  { value: 'lab' as CoursePart, label: 'Lab' },
];

function useFilters() {
  const { data } = useAlloc();
  const [dept, setDept] = useState('');
  const [year, setYear] = useState('');
  const [q, setQ] = useState('');
  const depts = [...new Set(data.courses.map((c) => c.department))].sort();
  const bar = (
    <>
      <input className="input sm" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      <select className="select sm" value={dept} onChange={(e) => setDept(e.target.value)}>
        <option value="">All departments</option>
        {depts.map((d) => (
          <option key={d}>{d}</option>
        ))}
      </select>
      <select className="select sm" value={year} onChange={(e) => setYear(e.target.value)}>
        <option value="">All years</option>
        {data.settings.years.map((y) => (
          <option key={y} value={y}>
            Year {y}
          </option>
        ))}
      </select>
    </>
  );
  return { dept, year, q: q.trim().toLowerCase(), bar };
}

// ---------------- By course ----------------
export function ByCourse() {
  const { view, focus } = useAlloc();
  const f = useFilters();
  const [show, setShow] = useState('all');
  const [openId, setOpenId] = useState<number | null>(focus.courseId ?? null);
  useEffect(() => setOpenId(focus.courseId ?? null), [focus]);
  const list = view.courses.filter(
    (c) =>
      (!f.dept || c.course.department === f.dept) &&
      (!f.year || String(c.course.year_of_study) === f.year) &&
      (!f.q || `${c.course.name} ${c.course.code} ${c.classLabel} ${c.candidates.map((x) => x.teacher.name).join(' ')}`.toLowerCase().includes(f.q)) &&
      (show === 'all' ||
        (show === 'clash' && c.firstChoiceCount > 1) ||
        (show === 'unchosen' && !c.candidates.length) ||
        (show === 'open' && !c.covered) ||
        (show === 'done' && c.covered)),
  );
  // group by department → year → curriculum semester
  const groups = new Map<string, CourseView[]>();
  for (const c of list) {
    const k = `${c.course.department} · Year ${c.course.year_of_study}${c.course.curriculum_semester ? ` · Sem ${c.course.curriculum_semester}` : ''}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const open = view.courses.find((c) => c.course.id === openId) ?? null;
  return (
    <div className="stack">
      <div className="filters">
        {f.bar}
        <select className="select sm" value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="all">All courses</option>
          <option value="open">Not allocated</option>
          <option value="done">Allocated</option>
          <option value="clash">Clashes (several 1st choices)</option>
          <option value="unchosen">Nobody chose</option>
        </select>
      </div>
      <div className="small muted">Click a course to see everyone who chose it, how well each fits, and to allocate it.</div>
      {[...groups.entries()].map(([g, cs]) => (
        <div key={g} className="stack" style={{ gap: 6 }}>
          <div className="between">
            <h3>{g}</h3>
            <span className="badge neutral">{cs.length} course{cs.length > 1 ? 's' : ''}</span>
          </div>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Class</th>
                  <th className="num">Load</th>
                  <th>1st choice</th>
                  <th>2nd choice</th>
                  <th>3rd+ choice</th>
                  <th>Allocated to</th>
                </tr>
              </thead>
              <tbody>
                {cs.map((c) => {
                  const by = (p: (n: number) => boolean) => c.candidates.filter((x) => p(x.priority)).map((x) => x.teacher.name);
                  return (
                    <tr key={c.course.id} className="click" onClick={() => setOpenId(c.course.id)}>
                      <td>
                        <div className="bold">{c.course.name}</div>
                        <div className="tiny muted">
                          {[c.course.code, c.course.crhr ? `${c.course.crhr} CrHr` : '', c.course.lab_hours ? `lab ${c.course.lab_hours}h×${c.course.lab_sections ?? 1}` : ''].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="small">{c.classLabel}</td>
                      <td className="num">{c.load.toFixed(2)}</td>
                      <td className="small">
                        {by((p) => p === 1).join(', ') || <span className="faint">–</span>}
                        {c.firstChoiceCount > 1 && (
                          <div>
                            <span className="badge warn">clash</span>
                          </div>
                        )}
                      </td>
                      <td className="small">{by((p) => p === 2).join(', ') || <span className="faint">–</span>}</td>
                      <td className="small">{by((p) => p >= 3).join(', ') || <span className="faint">–</span>}</td>
                      <td className="small">
                        {c.assigned.length ? (
                          c.assigned.map((a) => (
                            <div key={a.id}>
                              <span className={`badge ${a.status === 'final' ? 'ok' : 'info'}`}>{a.teacher?.name}</span>
                              {a.part !== 'all' && <span className="tiny faint"> {partLabel(a.part)}</span>}
                            </div>
                          ))
                        ) : !c.candidates.length ? (
                          <span className="badge error">nobody chose</span>
                        ) : (
                          <span className="badge neutral">not allocated</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {!list.length && <div className="card small muted">No courses match.</div>}
      <CourseDetail c={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

function CourseDetail({ c, onClose }: { c: CourseView | null; onClose: () => void }) {
  const { data, view, act, toast } = useAlloc();
  const [other, setOther] = useState('');
  const [part, setPart] = useState<CoursePart>('all');
  if (!c) return null;
  const a = data.settings.allocation;
  const loadOf = (id: number) => view.teachers.find((t) => t.teacher.id === id);
  const doAssign = async (teacherId: number, p: CoursePart) => {
    await act({ action: 'assign', courseId: c.course.id, teacherId, part: p });
    toast('Allocated');
  };
  return (
    <Modal open={!!c} onClose={onClose} title={c.course.name} wide>
      <div className="stack-lg">
        <div className="row small muted">
          <span>{c.classLabel}</span>·<span>Year {c.course.year_of_study}</span>
          {c.course.curriculum_semester && (
            <>
              ·<span>Sem {c.course.curriculum_semester}</span>
            </>
          )}
          ·<span>{c.course.crhr ?? '–'} CrHr</span>·
          <span>
            Lec {c.course.lec_hours ?? 0}h×{c.course.lec_sections ?? 1} · Lab {c.course.lab_hours ?? 0}h×{c.course.lab_sections ?? 1} · Tut {c.course.tut_hours ?? 0}h×
            {c.course.tut_sections ?? 1}
          </span>
          ·<span className="bold">Load {c.load.toFixed(2)} h</span>
          {c.course.students && (
            <>
              ·<span>{c.course.students} students</span>
            </>
          )}
        </div>

        <div className="stack">
          <h3>Allocated</h3>
          {c.assigned.length ? (
            c.assigned.map((x) => (
              <div key={x.id} className="between card tight">
                <span>
                  <b>{x.teacher?.name}</b> · {partLabel(x.part)} · {courseLoad(c.course, x.part, a).load.toFixed(2)} h{' '}
                  <span className={`badge ${x.status === 'final' ? 'ok' : 'info'}`}>{x.status}</span>{' '}
                  <span className="tiny faint">{x.source}</span>
                </span>
                <button
                  className="btn xs danger"
                  onClick={async () => {
                    await act({ action: 'unassign', id: x.id });
                    toast('Removed');
                  }}
                >
                  Remove
                </button>
              </div>
            ))
          ) : (
            <div className="small muted">Not allocated yet.</div>
          )}
        </div>

        <div className="stack">
          <h3>Who chose it ({c.candidates.length}) — best fit first</h3>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Teacher</th>
                  <th>Choice</th>
                  <th>Wants</th>
                  <th>Degree · exp.</th>
                  <th>Taught before</th>
                  <th className="num">Load now → after</th>
                  <th className="num">Fit</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {c.candidates.map((x) => {
                  const tv = loadOf(x.teacher.id);
                  const after = (tv?.total ?? 0) + courseLoad(c.course, x.part, a).load;
                  const isAssigned = c.assigned.some((y) => y.teacher_id === x.teacher.id);
                  return (
                    <tr key={x.teacher.id}>
                      <td className="small bold">
                        {x.teacher.name}
                        <div className="tiny faint">{x.teacher.department}</div>
                      </td>
                      <td>
                        <PriBadge p={x.priority} />
                      </td>
                      <td className="small">{partLabel(x.part)}</td>
                      <td className="small">
                        {x.teacher.degree || '–'} · {x.teacher.experience ?? '–'} yr
                      </td>
                      <td>{x.taughtBefore ? <span className="badge ok">Yes</span> : <span className="faint small">No</span>}</td>
                      <td className="num">
                        {(tv?.total ?? 0).toFixed(1)} → <b style={{ color: after > a.standardLoad ? 'var(--err)' : undefined }}>{after.toFixed(1)}</b>
                      </td>
                      <td className="num" title={x.reasons.join(', ')}>
                        {x.score.toFixed(0)}
                      </td>
                      <td>
                        {!isAssigned && (
                          <button className="btn xs primary" onClick={() => doAssign(x.teacher.id, x.part)}>
                            Allocate
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!c.candidates.length && (
                  <tr>
                    <td colSpan={8} className="center muted">
                      Nobody chose this course. Allocate someone below.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="tiny muted">Fit: 1st/2nd/3rd choice (40/28/18), taught before (+15), degree, experience and remaining load room.</p>
        </div>

        <div className="stack">
          <h3>Allocate someone else</h3>
          <div className="row">
            <select className="select sm" style={{ width: 'auto', minWidth: 240 }} value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">Choose a teacher…</option>
              {view.teachers
                .filter((t) => t.teacher.active)
                .sort((x, y) => Number(y.teacher.department === c.course.department) - Number(x.teacher.department === c.course.department) || x.total - y.total)
                .map((t) => (
                  <option key={t.teacher.id} value={t.teacher.id}>
                    {t.teacher.name} ({t.teacher.department}) — load {t.total.toFixed(1)}
                    {taughtBefore(t.teacher, c.course) ? ' · taught before' : ''}
                  </option>
                ))}
            </select>
            {(c.course.lab_hours ?? 0) > 0 && <Seg options={PART_OPTIONS} value={part} onChange={setPart} />}
            <button className="btn sm primary" disabled={!other} onClick={() => doAssign(Number(other), part)}>
              Allocate
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- By teacher ----------------
export function ByTeacher() {
  const { view, data, focus, act, toast } = useAlloc();
  const f = useFilters();
  const [show, setShow] = useState('active');
  const [openId, setOpenId] = useState<number | null>(focus.teacherId ?? null);
  const [adding, setAdding] = useState(false);
  useEffect(() => setOpenId(focus.teacherId ?? null), [focus]);
  const a = data.settings.allocation;
  const list = view.teachers
    .filter((t) => (show === 'all' ? true : show === 'active' ? t.teacher.active : show === 'over' ? t.overload > 0 : show === 'none' ? !t.choices.length && t.teacher.active : !t.assigned.length && t.teacher.active))
    .filter((t) => (!f.dept || t.teacher.department === f.dept) && (!f.q || `${t.teacher.name} ${t.teacher.specialization}`.toLowerCase().includes(f.q)))
    .sort((x, y) => x.teacher.department.localeCompare(y.teacher.department) || x.teacher.name.localeCompare(y.teacher.name));
  const open = view.teachers.find((t) => t.teacher.id === openId) ?? null;
  return (
    <div className="stack">
      <div className="filters">
        {f.bar}
        <select className="select sm" value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="active">Active teachers</option>
          <option value="all">All, incl. hidden</option>
          <option value="over">Over load</option>
          <option value="none">Sent no choices</option>
          <option value="noalloc">No course yet</option>
        </select>
        <span className="grow" />
        <button className="btn sm primary" onClick={() => setAdding(true)}>
          ＋ Add teacher
        </button>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Teacher</th>
              <th>Profile</th>
              <th>Choices</th>
              <th>Allocated</th>
              <th className="num">Course load</th>
              <th className="num">Lab h</th>
              <th className="num">Other load</th>
              <th className="num">Total</th>
              <th className="num">Over load</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.teacher.id} className={`click${t.teacher.active ? '' : ' dim'}`} onClick={() => setOpenId(t.teacher.id)}>
                <td>
                  <div className="bold">{t.teacher.name}</div>
                  <div className="tiny muted">
                    {t.teacher.department}
                    {t.teacher.status !== 'Active' ? ` · ${t.teacher.status}` : ''}
                    {t.teacher.source === 'teacher' ? ' · added by teacher' : ''}
                  </div>
                </td>
                <td className="small">
                  {t.teacher.degree || <span className="faint">degree?</span>} · {t.teacher.experience ?? '–'} yr
                  {t.teacher.specialization && <div className="tiny faint">{t.teacher.specialization}</div>}
                </td>
                <td className="small">
                  {t.choices.length ? (
                    <>
                      {t.choices.slice(0, 3).map((c) => (
                        <div key={c.id}>
                          <PriBadge p={c.priority} /> {c.course?.name}
                        </div>
                      ))}
                      {t.choices.length > 3 && <div className="tiny faint">+{t.choices.length - 3} more</div>}
                    </>
                  ) : (
                    <span className="badge neutral">no choices</span>
                  )}
                </td>
                <td className="small">
                  {t.assigned.length ? t.assigned.map((x) => <div key={x.id}>{x.course?.name}{x.part !== 'all' ? ` (${partLabel(x.part)})` : ''}</div>) : <span className="faint">–</span>}
                </td>
                <td className="num">{t.courseLoad.toFixed(2)}</td>
                <td className="num">{t.labHours.toFixed(1)}</td>
                <td className="num">{t.extra.toFixed(2)}</td>
                <td className="num bold">{t.total.toFixed(2)}</td>
                <td className="num">
                  <span className={`badge ${t.overload > 0 ? (t.total > t.cap ? 'error' : 'warn') : 'ok'}`}>
                    {t.overload > 0 ? '+' : ''}
                    {t.overload.toFixed(2)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        Over load = total − {a.standardLoad} h. Red: above the teacher&apos;s limit ({a.standardLoad} + {a.maxOverload} h unless set per teacher).
      </p>
      <TeacherDetail t={open} onClose={() => setOpenId(null)} />
      <ProfileEditor
        open={adding}
        title="Add teacher"
        initial={null}
        onClose={() => setAdding(false)}
        onSave={async (p) => {
          await act({ action: 'addTeacher', teacher: p });
          toast('Teacher added');
          setAdding(false);
        }}
      />
    </div>
  );
}

function TeacherDetail({ t, onClose }: { t: TeacherView | null; onClose: () => void }) {
  const { data, act, toast } = useAlloc();
  const [editing, setEditing] = useState(false);
  if (!t) return null;
  const a = data.settings.allocation;
  const p = t.teacher;
  return (
    <Modal open={!!t} onClose={onClose} title={p.name} wide>
      <div className="stack-lg">
        <div className="grid-3">
          <div className="card tight">
            <div className="label">Profile</div>
            <div className="small">
              {p.department} · {p.rank ? `${p.rank} · ` : ''}{p.degree || 'degree?'} · {p.experience ?? '–'} yr · {p.status}
            </div>
            {p.specialization && <div className="small muted">{p.specialization}</div>}
            <button className="btn xs" style={{ marginTop: 6 }} onClick={() => setEditing(true)}>
              Edit profile
            </button>
          </div>
          <div className="card tight">
            <div className="label">Load</div>
            <div className="small">
              Courses {t.courseLoad.toFixed(2)} h (lab {t.labHours.toFixed(1)} h) + other {t.extra.toFixed(2)} h = <b>{t.total.toFixed(2)} h</b>
            </div>
            <div className="small" style={{ color: t.overload > 0 ? 'var(--err)' : 'var(--ok)' }}>
              Over load: {t.overload > 0 ? '+' : ''}
              {t.overload.toFixed(2)} h (standard {t.std}, limit {t.cap})
            </div>
          </div>
          <div className="card tight">
            <div className="label">Other loads</div>
            <div className="tiny muted">
              Research {p.research} · Position {p.position_load} · HDP {p.hdp} · Batch adv. {p.batch_advisor} · Project adv. {p.project_advisor} · QA {p.qa_committee} · Other {p.other_load}
            </div>
            <div className="tiny muted">Choices sent: {t.submittedAt ? fmtDate(t.submittedAt) : 'not yet'}</div>
          </div>
        </div>

        <div className="stack">
          <h3>Choices</h3>
          <div className="table-wrap">
            <table className="t">
              <tbody>
                {t.choices.map((c) => {
                  const given = t.assigned.some((x) => x.course_id === c.course_id);
                  return (
                    <tr key={c.id}>
                      <td>
                        <PriBadge p={c.priority} />
                      </td>
                      <td className="small bold">
                        {c.course?.name}
                        <div className="tiny faint">{c.course ? `${classLabel(c.course)} · Year ${c.course.year_of_study}` : ''}</div>
                      </td>
                      <td className="small">{partLabel(c.part)}</td>
                      <td className="num small">{c.course ? courseLoad(c.course, c.part, a).load.toFixed(2) : '–'} h</td>
                      <td className="small">{c.course && taughtBefore(p, c.course) ? <span className="badge ok">taught before</span> : null}</td>
                      <td>
                        {given ? (
                          <span className="badge ok">allocated</span>
                        ) : (
                          <button
                            className="btn xs primary"
                            onClick={async () => {
                              await act({ action: 'assign', courseId: c.course_id, teacherId: p.id, part: c.part });
                              toast('Allocated');
                            }}
                          >
                            Allocate
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!t.choices.length && (
                  <tr>
                    <td className="muted center">No choices sent.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {t.choices.length > 0 && (
            <button
              className="btn xs danger"
              style={{ alignSelf: 'flex-start' }}
              onClick={async () => {
                if (!window.confirm(`Delete all of ${p.name}'s choices for this round? They can send new ones.`)) return;
                await act({ action: 'clearChoices', teacherId: p.id });
                toast('Choices cleared');
              }}
            >
              Clear choices
            </button>
          )}
        </div>

        <div className="stack">
          <h3>Allocated courses</h3>
          {t.assigned.map((x) => (
            <div key={x.id} className="between card tight">
              <span className="small">
                <b>{x.course?.name}</b> · {x.course ? classLabel(x.course) : ''} · {partLabel(x.part)} · {x.load.toFixed(2)} h{' '}
                <span className={`badge ${x.status === 'final' ? 'ok' : 'info'}`}>{x.status}</span>
              </span>
              <button
                className="btn xs danger"
                onClick={async () => {
                  await act({ action: 'unassign', id: x.id });
                  toast('Removed');
                }}
              >
                Remove
              </button>
            </div>
          ))}
          {!t.assigned.length && <div className="small muted">None yet.</div>}
        </div>

        <div className="stack">
          <h3>Courses taught before</h3>
          <div className="small">{p.past_courses.split('\n').filter(Boolean).join(' · ') || <span className="faint">None recorded</span>}</div>
        </div>
      </div>
      <ProfileEditor
        open={editing}
        title={`Edit ${p.name}`}
        initial={p}
        onClose={() => setEditing(false)}
        onSave={async (np) => {
          await act({ action: 'saveProfile', teacher: { ...np, id: p.id } });
          toast('Profile saved');
          setEditing(false);
        }}
      />
    </Modal>
  );
}

const BLANK: Omit<TeacherProfile, 'id'> = {
  name: '',
  department: '',
  active: true,
  source: 'admin',
  degree: '',
  experience: null,
  specialization: '',
  status: 'Active',
  past_courses: '',
  research: 0,
  position_load: 0,
  hdp: 0,
  batch_advisor: 0,
  project_advisor: 0,
  qa_committee: 0,
  max_load: null,
  notes: '',
  rank: '',
  std_load: null,
  other_load: 0,
  pin_set: false,
};

export function ProfileEditor({
  open,
  title,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  initial: TeacherProfile | null;
  onClose: () => void;
  onSave: (p: Omit<TeacherProfile, 'id'>) => Promise<void>;
}) {
  const { data } = useAlloc();
  const [p, setP] = useState<Omit<TeacherProfile, 'id'>>(initial ?? { ...BLANK, department: data.settings.departments[0]?.code ?? '' });
  const [err, setErr] = useState('');
  useEffect(() => {
    if (open) {
      setP(initial ?? { ...BLANK, department: data.settings.departments[0]?.code ?? '' });
      setErr('');
    }
  }, [open, initial, data.settings.departments]);
  const numField = (k: keyof typeof p, label: string) => (
    <label className="field">
      <span className="label">{label}</span>
      <input className="input sm" type="number" step="0.01" value={(p[k] as number | null) ?? ''} onChange={(e) => setP({ ...p, [k]: e.target.value === '' ? null : Number(e.target.value) })} />
    </label>
  );
  return (
    <Modal open={open} onClose={onClose} title={title} wide>
      <div className="stack">
        <div className="grid-3">
          <label className="field">
            <span className="label">Name</span>
            <input className="input sm" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} autoFocus={!initial} />
          </label>
          <label className="field">
            <span className="label">Department</span>
            <select className="select sm" value={p.department} onChange={(e) => setP({ ...p, department: e.target.value })}>
              {data.settings.departments.map((d) => (
                <option key={d.code}>{d.code}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Status</span>
            <select className="select sm" value={p.status} onChange={(e) => setP({ ...p, status: e.target.value })}>
              {['Active', 'Part-time', 'Contract', 'Requested', 'Study Leave', 'Maternity Leave', 'On Leave'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Degree</span>
            <select className="select sm" value={p.degree} onChange={(e) => setP({ ...p, degree: e.target.value })}>
              {['', 'BSc', 'MSc', 'PhD', 'Other'].map((s) => (
                <option key={s} value={s}>
                  {s || '—'}
                </option>
              ))}
            </select>
          </label>
          {numField('experience', 'Years of experience')}
          <label className="field">
            <span className="label">Academic rank</span>
            <input className="input sm" value={p.rank} placeholder="e.g. Lecturer, Assist. Professor" onChange={(e) => setP({ ...p, rank: e.target.value })} />
          </label>
          <label className="field">
            <span className="label">Specialization / background</span>
            <input className="input sm" value={p.specialization} onChange={(e) => setP({ ...p, specialization: e.target.value })} />
          </label>
        </div>
        <div className="label">Other loads (hours, as in the course offering sheet)</div>
        <div className="grid-3">
          {numField('research', 'Research')}
          {numField('position_load', 'Position')}
          {numField('hdp', 'HDP')}
          {numField('batch_advisor', 'Batch advisor')}
          {numField('project_advisor', 'Project advisor')}
          {numField('qa_committee', 'QA committee')}
          {numField('other_load', 'Other load (e.g. masters class)')}
          {numField('std_load', 'Standard load (9 / 12; empty = Settings)')}
          {numField('max_load', 'Personal max load (optional)')}
        </div>
        <label className="field">
          <span className="label">Courses taught before (one per line)</span>
          <textarea className="textarea" value={p.past_courses} onChange={(e) => setP({ ...p, past_courses: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">Notes</span>
          <input className="input sm" value={p.notes} onChange={(e) => setP({ ...p, notes: e.target.value })} />
        </label>
        <label className="row small">
          <input type="checkbox" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Show in the teacher lists
        </label>
        {err && <div className="alert error">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={async () => {
              try {
                await onSave(p);
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- Matrix ----------------
export function Matrix() {
  const { view, data, act, toast } = useAlloc();
  const depts = [...new Set(data.courses.map((c) => c.department))].sort();
  // Open on the first department where someone has chosen a course.
  const [dept, setDept] = useState(depts.find((d) => view.courses.some((c) => c.course.department === d && c.candidates.length)) ?? depts[0] ?? '');
  const [onlyChoosers, setOnlyChoosers] = useState(true);
  const courses = view.courses.filter((c) => !dept || c.course.department === dept).sort((a, b) => a.course.year_of_study - b.course.year_of_study || a.course.name.localeCompare(b.course.name));
  const ids = new Set(courses.map((c) => c.course.id));
  const teachers = useMemo(
    () =>
      view.teachers
        .filter((t) => t.teacher.active)
        .filter((t) => (onlyChoosers ? t.choices.some((c) => ids.has(c.course_id)) || t.assigned.some((x) => ids.has(x.course_id)) : t.teacher.department === dept || t.choices.some((c) => ids.has(c.course_id))))
        .sort((a, b) => a.teacher.name.localeCompare(b.teacher.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view, dept, onlyChoosers],
  );
  return (
    <div className="stack">
      <div className="filters">
        <select className="select sm" value={dept} onChange={(e) => setDept(e.target.value)}>
          {depts.map((d) => (
            <option key={d}>{d}</option>
          ))}
          <option value="">All departments</option>
        </select>
        <label className="row small">
          <input type="checkbox" checked={onlyChoosers} onChange={(e) => setOnlyChoosers(e.target.checked)} /> Only teachers who chose these courses
        </label>
      </div>
      <div className="small muted">
        Each cell shows the teacher&apos;s choice number for the course. Click a cell to allocate (or remove) — <span className="badge ok">✓</span> = allocated.
      </div>
      <div className="table-wrap" style={{ maxHeight: '70vh' }}>
        <table className="t">
          <thead>
            <tr>
              <th style={{ position: 'sticky', left: 0, zIndex: 2 }}>Course</th>
              {teachers.map((t) => (
                <th key={t.teacher.id} className="center" style={{ minWidth: 70, whiteSpace: 'normal' }}>
                  {t.teacher.name}
                  <div className="tiny" style={{ color: t.overload > 0 ? 'var(--err)' : undefined, textTransform: 'none' }}>
                    {t.total.toFixed(1)} h
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {courses.map((c, i) => {
              const newYear = i === 0 || courses[i - 1].course.year_of_study !== c.course.year_of_study;
              return (
                <Fragment key={c.course.id}>
                  {newYear && (
                    <tr>
                      <td colSpan={teachers.length + 1} className="bold small" style={{ background: 'var(--bg)' }}>
                        Year {c.course.year_of_study}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className="small" style={{ position: 'sticky', left: 0, background: 'var(--card)', zIndex: 1, minWidth: 220 }}>
                      <b>{c.course.name}</b>
                      <div className="tiny faint">
                        {c.classLabel} · {c.load.toFixed(2)} h {!c.covered && <span className="badge neutral">open</span>}
                      </div>
                    </td>
                    {teachers.map((t) => {
                      const cand = c.candidates.find((x) => x.teacher.id === t.teacher.id);
                      const al = c.assigned.find((x) => x.teacher_id === t.teacher.id);
                      return (
                        <td
                          key={t.teacher.id}
                          className="center"
                          style={{ cursor: 'pointer', background: al ? 'var(--ok-soft)' : undefined }}
                          title={cand ? cand.reasons.join(', ') : 'Did not choose this course'}
                          onClick={async () => {
                            if (al) {
                              await act({ action: 'unassign', id: al.id });
                              toast(`${t.teacher.name} removed from ${c.course.name}`);
                            } else {
                              await act({ action: 'assign', courseId: c.course.id, teacherId: t.teacher.id, part: cand?.part ?? 'all' });
                              toast(`${c.course.name} → ${t.teacher.name}`);
                            }
                          }}
                        >
                          {cand ? <PriBadge p={cand.priority} /> : <span className="faint">·</span>}
                          {al && <div className="bold" style={{ color: 'var(--ok)' }}>✓{al.part !== 'all' ? ` ${al.part}` : ''}</div>}
                        </td>
                      );
                    })}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
