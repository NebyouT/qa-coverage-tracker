'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/client';
import { buildView, type AllocationView } from '@/lib/allocation';
import type { Allocation, ChoiceEvent, ChoiceSubmission, Course, CourseChoice, Settings, TeacherProfile } from '@/lib/types';
import { ErrorBox, Loading } from '@/components/ui';
import { ByCourse, ByTeacher, Matrix } from './Views';
import { AllocCourses, AutoAllocate, ImportExport } from './Manage';
import { SubmissionsLog } from './Log';

export type AllocData = {
  settings: Settings;
  teachers: TeacherProfile[];
  courses: Course[];
  choices: CourseChoice[];
  allocations: Allocation[];
  submissions: ChoiceSubmission[];
  events: ChoiceEvent[];
};

type Ctx = {
  data: AllocData;
  view: AllocationView;
  reload: () => Promise<void>;
  act: <T = any>(body: Record<string, unknown>, url?: string) => Promise<T>;
  toast: (m: string) => void;
  goto: (t: Tab, focus?: { courseId?: number; teacherId?: number }) => void;
  focus: { courseId?: number; teacherId?: number };
  openAuto: () => void;
};

const AllocCtx = createContext<Ctx | null>(null);
export const useAlloc = () => {
  const c = useContext(AllocCtx);
  if (!c) throw new Error('AllocCtx missing');
  return c;
};

type Tab = 'overview' | 'courses' | 'teachers' | 'matrix' | 'log' | 'manage' | 'files' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'courses', label: 'By course' },
  { id: 'teachers', label: 'By teacher' },
  { id: 'matrix', label: 'Matrix' },
  { id: 'log', label: 'Submissions & log' },
  { id: 'manage', label: 'Course list' },
  { id: 'files', label: 'Import & export' },
  { id: 'settings', label: 'Settings' },
];

export default function AllocationApp() {
  const [data, setData] = useState<AllocData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [focus, setFocus] = useState<{ courseId?: number; teacherId?: number }>({});
  const [toastMsg, setToastMsg] = useState('');
  const [auto, setAuto] = useState(false);

  const reload = useCallback(async () => {
    setError('');
    try {
      setData(await api<AllocData>('/api/admin/allocation'));
    } catch (e) {
      const m = (e as Error).message;
      if (/sign in/i.test(m)) window.location.reload();
      setError(m);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  const view = useMemo(
    () => (data ? buildView({
            settings: data.settings.allocation,
            courses: data.courses,
            teachers: data.teachers,
            choices: data.choices,
            allocations: data.allocations,
            submissions: data.submissions,
          }) : null),
    [data],
  );
  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.setTimeout(() => setToastMsg(''), 2600);
  }, []);

  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data || !view) return <Loading />;

  const ctx: Ctx = {
    data,
    view,
    reload,
    toast,
    focus,
    act: async <T,>(body: Record<string, unknown>, url = '/api/admin/allocation') => {
      const r = await api<T>(url, body);
      await reload();
      return r;
    },
    goto: (t, f) => {
      setFocus(f ?? {});
      setTab(t);
      window.scrollTo({ top: 0 });
    },
    openAuto: () => setAuto(true),
  };
  const a = data.settings.allocation;

  return (
    <AllocCtx.Provider value={ctx}>
      <div className="between" style={{ marginBottom: 8 }}>
        <div className="small muted">
          Allocation round: <b>{a.academicYear} · {a.semester}</b> · selection {a.open ? <span className="badge ok">open</span> : <span className="badge neutral">closed</span>}{' '}
          {a.published ? <span className="badge info">results visible to teachers</span> : null}
        </div>
        <button className="btn sm primary" onClick={() => setAuto(true)}>
          ✨ Auto-allocate
        </button>
      </div>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => ctx.goto(t.id)}>
            {t.label}
            {t.id === 'courses' && view.clashes.length > 0 && <span className="count">{view.clashes.length}</span>}
            {t.id === 'log' && data.submissions.some((x) => x.status === 'pending') && (
              <span className="count">{data.submissions.filter((x) => x.status === 'pending').length}</span>
            )}
            {t.id === 'teachers' && view.teachers.some((x) => x.overload > 0) && (
              <span className="count">{view.teachers.filter((x) => x.overload > 0).length}</span>
            )}
          </button>
        ))}
      </nav>
      {tab === 'overview' && <Overview />}
      {tab === 'courses' && <ByCourse />}
      {tab === 'teachers' && <ByTeacher />}
      {tab === 'matrix' && <Matrix />}
      {tab === 'log' && <SubmissionsLog />}
      {tab === 'manage' && <AllocCourses />}
      {tab === 'files' && <ImportExport />}
      {tab === 'settings' && <AllocSettings />}
      <AutoAllocate open={auto} onClose={() => setAuto(false)} />
      {toastMsg && (
        <div className="alert ok" style={{ position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', zIndex: 60, boxShadow: 'var(--shadow)' }}>
          {toastMsg}
        </div>
      )}
    </AllocCtx.Provider>
  );
}

function Overview() {
  const { data, view, goto, act, toast, openAuto } = useAlloc();
  const a = data.settings.allocation;
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  const active = view.teachers.filter((t) => t.teacher.active);
  const overloaded = active.filter((t) => t.overload > 0);
  const finals = data.allocations.filter((x) => x.status === 'final').length;

  // Per department → year → curriculum semester: courses offered, chosen, allocated, load.
  type G = { dept: string; year: number; sem: string; offered: number; chosen: number; allocated: number; load: number };
  const groups = new Map<string, G>();
  for (const c of view.courses) {
    const k = `${c.course.department}|${c.course.year_of_study}|${c.course.curriculum_semester}`;
    const g = groups.get(k) ?? { dept: c.course.department, year: c.course.year_of_study, sem: c.course.curriculum_semester, offered: 0, chosen: 0, allocated: 0, load: 0 };
    g.offered++;
    if (c.candidates.length) g.chosen++;
    if (c.covered) g.allocated++;
    g.load += c.load;
    groups.set(k, g);
  }
  const rows = [...groups.values()].sort((x, y) => x.dept.localeCompare(y.dept) || x.year - y.year || x.sem.localeCompare(y.sem));
  const depts = [...new Set(rows.map((r) => r.dept))];
  const capacity = (d: string) => {
    const ts = active.filter((t) => t.teacher.department === d && !/leave/i.test(t.teacher.status));
    return { teachers: ts.length, available: ts.reduce((n, t) => n + Math.max(a.standardLoad - t.extra, 0), 0) };
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Link copied');
    } catch {
      window.prompt('Copy this link', text);
    }
  };

  return (
    <div className="stack-lg">
      <div className="grid-2">
        <div className="card stack">
          <h2>Link for teachers</h2>
          <div className="between" style={{ flexWrap: 'nowrap' }}>
            <span className="small mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {origin}/course-selection
            </span>
            <button className="btn sm" onClick={() => copy(`${origin}/course-selection`)}>
              Copy
            </button>
          </div>
          <p className="small muted">
            Teachers find their name, check their profile (degree, experience, courses taught before) and rank their courses: 1st, 2nd, 3rd
            and more. Each new send is kept; the newest set counts.
          </p>
          <div className="row">
            <label className="row small">
              <input type="checkbox" checked={a.open} onChange={(e) => act({ action: 'saveSettings', allocation: { ...a, open: e.target.checked } })} />
              Selection open
            </label>
            <label className="row small">
              <input type="checkbox" checked={a.published} onChange={(e) => act({ action: 'saveSettings', allocation: { ...a, published: e.target.checked } })} />
              Teachers can see their allocated courses
            </label>
          </div>
        </div>
        <div className="card stack">
          <h2>Allocation steps</h2>
          <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
            <li>
              Add teachers and courses (<button className="link-btn" onClick={() => goto('files')}>Import & export</button>).
            </li>
            <li>Share the link; teachers send ranked choices.</li>
            <li>
              Press <button className="link-btn" onClick={openAuto}>Auto-allocate</button> for a draft, then adjust in{' '}
              <button className="link-btn" onClick={() => goto('courses')}>By course</button> or the{' '}
              <button className="link-btn" onClick={() => goto('matrix')}>Matrix</button>.
            </li>
            <li>Check loads in By teacher, then Finalize. Final allocations become the teachers of each course in QA reporting.</li>
          </ol>
          <div className="row">
            <button
              className="btn sm primary"
              disabled={!data.allocations.length}
              onClick={async () => {
                if (!window.confirm('Finalize the allocation? Each allocated course will get exactly these teachers in QA reporting. You can still change it later.')) return;
                const r = await act<{ finalized: number; courses: number }>({ action: 'finalize' });
                toast(`Finalized ${r.finalized} allocation(s) on ${r.courses} course(s)`);
              }}
            >
              Finalize allocation
            </button>
            {finals > 0 && (
              <button className="btn sm" onClick={() => act({ action: 'reopen' })}>
                Back to draft
              </button>
            )}
            <span className="small muted">{finals ? `${finals} final` : 'Nothing final yet'}</span>
          </div>
        </div>
      </div>

      <div className="kpis">
        <Kpi v={`${view.responded} / ${active.length}`} l="teachers sent choices" onClick={() => goto('teachers')} />
        <Kpi v={view.courses.length} l="courses to allocate" onClick={() => goto('courses')} />
        <Kpi v={view.unchosen.length} l="courses nobody chose" warn={view.unchosen.length > 0} onClick={() => goto('courses')} />
        <Kpi v={view.clashes.length} l="clashes (several 1st choices)" warn={view.clashes.length > 0} onClick={() => goto('courses')} />
        <Kpi v={`${view.courses.length - view.unassigned.length} / ${view.courses.length}`} l="courses allocated" onClick={() => goto('courses')} />
        <Kpi v={overloaded.length} l={`teachers over ${a.standardLoad} h`} warn={overloaded.length > 0} onClick={() => goto('teachers')} />
      </div>

      <div className="stack">
        <h2>Courses by department, year and semester</h2>
        <p className="small muted">“Sem.” is the course&apos;s semester in the curriculum (the Sem.r column of the offering).</p>
        {depts.map((d) => {
          const cap = capacity(d);
          const need = rows.filter((r) => r.dept === d).reduce((n, r) => n + r.load, 0);
          return (
            <div key={d} className="card stack" style={{ padding: 12 }}>
              <div className="between">
                <h3>{d}</h3>
                <span className={`badge ${need > cap.available ? 'warn' : 'ok'}`}>
                  needs {need.toFixed(1)} h · {cap.teachers} teachers can give {cap.available.toFixed(1)} h at standard load
                </span>
              </div>
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Year</th>
                      <th>Sem.</th>
                      <th className="num">Courses offered</th>
                      <th className="num">Chosen by someone</th>
                      <th className="num">Allocated</th>
                      <th className="num">Load (h)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows
                      .filter((r) => r.dept === d)
                      .map((r) => (
                        <tr key={`${r.year}${r.sem}`}>
                          <td>Year {r.year}</td>
                          <td>{r.sem || '–'}</td>
                          <td className="num bold">{r.offered}</td>
                          <td className="num">{r.chosen}</td>
                          <td className="num">
                            <span className={`badge ${r.allocated === r.offered ? 'ok' : 'warn'}`}>
                              {r.allocated} / {r.offered}
                            </span>
                          </td>
                          <td className="num">{r.load.toFixed(2)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
        {!rows.length && (
          <div className="card small muted">
            No courses in {a.academicYear} · {a.semester} yet. Import them in <button className="link-btn" onClick={() => goto('files')}>Import & export</button> or
            change the round in Settings.
          </div>
        )}
      </div>
    </div>
  );
}

function Kpi({ v, l, warn, onClick }: { v: string | number; l: string; warn?: boolean; onClick?: () => void }) {
  return (
    <button className="card kpi" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={onClick}>
      <div className="v" style={{ color: warn ? 'var(--warn)' : undefined }}>
        {v}
      </div>
      <div className="l">{l}</div>
    </button>
  );
}

function AllocSettings() {
  const { data, act, toast } = useAlloc();
  const [a, setA] = useState(data.settings.allocation);
  const [m, setM] = useState(data.settings.modules);
  useEffect(() => {
    setA(data.settings.allocation);
    setM(data.settings.modules);
  }, [data.settings]);
  const n = (k: keyof typeof a, label: string, step = '1') => (
    <label className="field">
      <span className="label">{label}</span>
      <input className="input sm" type="number" step={step} value={(a[k] as number) ?? ''} onChange={(e) => setA({ ...a, [k]: e.target.value === '' ? '' : Number(e.target.value) })} />
    </label>
  );
  return (
    <div className="stack-lg" style={{ maxWidth: 860 }}>
      <div className="card stack">
        <h2>Allocation round</h2>
        <p className="small muted">The semester being allocated (usually the next one). Courses of this year and semester are offered to teachers.</p>
        <div className="grid-3">
          <label className="field">
            <span className="label">Academic year</span>
            <input className="input sm" value={a.academicYear} onChange={(e) => setA({ ...a, academicYear: e.target.value })} />
          </label>
          <label className="field">
            <span className="label">Semester</span>
            <select className="select sm" value={a.semester} onChange={(e) => setA({ ...a, semester: e.target.value })}>
              {data.settings.semesters.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Telegram group link (shown when someone needs help)</span>
            <input className="input sm" value={a.telegramLink} placeholder="https://t.me/…" onChange={(e) => setA({ ...a, telegramLink: e.target.value })} />
          </label>
          <label className="field">
            <span className="label">Deadline shown to teachers</span>
            <input className="input sm" value={a.deadline} placeholder="e.g. 30 Dec" onChange={(e) => setA({ ...a, deadline: e.target.value })} />
          </label>
        </div>
      </div>
      <div className="card stack">
        <h2>Load rules (from the course offering sheet)</h2>
        <p className="small muted">
          Course load = lecture hours × lecture sections + lab factor × lab hours × lab sections + tutorial factor × tutorial hours × tutorial sections.
          Teacher total = course loads + research, position, HDP, advisors and QA committee. Over load = total − standard load.
        </p>
        <div className="grid-3">
          {n('standardLoad', 'Standard load (h)', '0.5')}
          {n('maxOverload', 'Allowed overload for auto-allocation (h)', '0.5')}
          {n('maxCoursesPerTeacher', 'Max courses per teacher (0 = no limit)')}
          {n('labFactor', 'Lab hour factor', '0.01')}
          {n('tutFactor', 'Tutorial hour factor', '0.01')}
          {n('minChoices', 'Ranked choices asked from each teacher')}
          {n('maxSubmissions', 'Sends allowed per name (first + changes)')}
        </div>
      </div>
      <div className="card stack">
        <h2>Parts of the system</h2>
        <label className="row">
          <input type="checkbox" checked={m.allocation} onChange={(e) => setM({ ...m, allocation: e.target.checked })} />
          Course allocation (the /course-selection page)
        </label>
        <label className="row">
          <input type="checkbox" checked={m.qa} onChange={(e) => setM({ ...m, qa: e.target.checked })} />
          QA coverage reporting (the /teacher and /student pages)
        </label>
        <p className="small muted">Switching a part off hides its pages from the home page and closes them. Nothing is deleted.</p>
      </div>
      <div className="row">
        <button
          className="btn primary"
          onClick={async () => {
            await act({ action: 'saveSettings', allocation: a, modules: m });
            toast('Settings saved');
          }}
        >
          Save settings
        </button>
      </div>
    </div>
  );
}
