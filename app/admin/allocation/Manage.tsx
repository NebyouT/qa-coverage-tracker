'use client';

import { useEffect, useMemo, useState } from 'react';
import { autoAllocate, courseLoad, ordinal, partLabel } from '@/lib/allocation';
import { classLabel } from '@/lib/normalize';
import type { Course } from '@/lib/types';
import { Modal } from '@/components/ui';
import { useAlloc } from './AllocationApp';

// ---------------- Course list of the round ----------------
type Edit = Omit<Course, 'id' | 'teacher_ids'> & { id?: number };

export function AllocCourses() {
  const { data, act, toast } = useAlloc();
  const a = data.settings.allocation;
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Edit | null>(null);
  const list = data.courses.filter((c) => `${c.name} ${c.code} ${classLabel(c)}`.toLowerCase().includes(q.trim().toLowerCase()));
  const blank = (): Edit => ({
    academic_year: a.academicYear,
    semester: a.semester,
    department: data.settings.departments[0]?.code ?? '',
    student_dept: '',
    section: '',
    year_of_study: data.settings.years[0] ?? 1,
    batch: '',
    code: '',
    name: '',
    crhr: null,
    total_chapters: null,
    has_lab: false,
    total_lab_sessions: null,
    students: null,
    lec_hours: null,
    lab_hours: null,
    tut_hours: null,
    lec_sections: null,
    lab_sections: null,
    tut_sections: null,
    curriculum_semester: '',
    source: 'admin',
  });
  return (
    <div className="stack">
      <div className="filters">
        <input className="input sm" placeholder="Search course" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="grow" />
        <button className="btn sm primary" onClick={() => setEditing(blank())}>
          ＋ Add course
        </button>
      </div>
      <div className="small muted">
        Courses offered in {a.academicYear} · {a.semester} ({data.courses.length}). Weight = load in hours from the lecture, lab and tutorial hours and sections.
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Course</th>
              <th>Dept</th>
              <th>Class</th>
              <th className="num">Year</th>
              <th>Sem.</th>
              <th className="num">CrHr</th>
              <th className="num">Lec h×sec</th>
              <th className="num">Lab h×sec</th>
              <th className="num">Tut h×sec</th>
              <th className="num">Weight (h)</th>
              <th className="num">Students</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} className="click" onClick={() => setEditing({ ...c })}>
                <td>
                  <span className="bold">{c.name}</span>
                  {c.code && <div className="tiny muted">{c.code}</div>}
                </td>
                <td>{c.department}</td>
                <td className="small">{classLabel(c)}</td>
                <td className="num">{c.year_of_study}</td>
                <td>{c.curriculum_semester || '–'}</td>
                <td className="num">{c.crhr ?? '–'}</td>
                <td className="num">{c.lec_hours !== null ? `${c.lec_hours}×${c.lec_sections ?? 1}` : '–'}</td>
                <td className="num">{c.lab_hours ? `${c.lab_hours}×${c.lab_sections ?? 1}` : '–'}</td>
                <td className="num">{c.tut_hours ? `${c.tut_hours}×${c.tut_sections ?? 1}` : '–'}</td>
                <td className="num bold">{courseLoad(c, 'all', a).load.toFixed(2)}</td>
                <td className="num">{c.students ?? '–'}</td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td colSpan={11} className="center muted" style={{ padding: 30 }}>
                  No courses in this round yet. Import a course list or the course offering in Import & export.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? `Edit ${editing.name}` : 'Add course'} wide>
        {editing && (
          <CourseForm
            c={editing}
            onChange={setEditing}
            onSave={async () => {
              await act({ action: 'saveCourse', course: { ...editing, has_lab: (editing.lab_hours ?? 0) > 0 } }, '/api/admin');
              toast('Course saved');
              setEditing(null);
            }}
            onDelete={
              editing.id
                ? async () => {
                    if (!window.confirm(`Delete ${editing.name}? Its choices and allocations are removed too.`)) return;
                    await act({ action: 'deleteCourse', id: editing.id }, '/api/admin');
                    toast('Course deleted');
                    setEditing(null);
                  }
                : undefined
            }
          />
        )}
      </Modal>
    </div>
  );
}

function CourseForm({ c, onChange, onSave, onDelete }: { c: Edit; onChange: (c: Edit) => void; onSave: () => Promise<void>; onDelete?: () => Promise<void> }) {
  const { data } = useAlloc();
  const [err, setErr] = useState('');
  const n = (v: string) => (v === '' ? null : Number(v));
  const numIn = (k: keyof Edit, label: string) => (
    <label className="field">
      <span className="label">{label}</span>
      <input className="input sm" type="number" step="0.5" value={(c[k] as number | null) ?? ''} onChange={(e) => onChange({ ...c, [k]: n(e.target.value) })} />
    </label>
  );
  return (
    <div className="stack">
      <label className="field">
        <span className="label">Course title</span>
        <input className="input sm" value={c.name} onChange={(e) => onChange({ ...c, name: e.target.value })} autoFocus={!c.id} />
      </label>
      <div className="grid-3">
        <label className="field">
          <span className="label">Code</span>
          <input className="input sm" value={c.code} onChange={(e) => onChange({ ...c, code: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">Department (offering)</span>
          <select className="select sm" value={c.department} onChange={(e) => onChange({ ...c, department: e.target.value })}>
            {data.settings.departments.map((d) => (
              <option key={d.code}>{d.code}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Students&apos; dept (if other)</span>
          <input className="input sm" value={c.student_dept} placeholder={c.department} onChange={(e) => onChange({ ...c, student_dept: e.target.value.toUpperCase() })} />
        </label>
        <label className="field">
          <span className="label">Section</span>
          <input className="input sm" value={c.section} placeholder="e.g. Sec 1" onChange={(e) => onChange({ ...c, section: e.target.value })} />
        </label>
        <label className="field">
          <span className="label">Class year</span>
          <select className="select sm" value={c.year_of_study} onChange={(e) => onChange({ ...c, year_of_study: Number(e.target.value) })}>
            {data.settings.years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Curriculum semester</span>
          <input className="input sm" value={c.curriculum_semester} placeholder="I / II" onChange={(e) => onChange({ ...c, curriculum_semester: e.target.value })} />
        </label>
        {numIn('crhr', 'Credit hours')}
        {numIn('students', 'Students')}
        <label className="field">
          <span className="label">Batch</span>
          <input className="input sm" value={c.batch} onChange={(e) => onChange({ ...c, batch: e.target.value })} />
        </label>
        {numIn('lec_hours', 'Lecture h/week')}
        {numIn('lab_hours', 'Lab h/week')}
        {numIn('tut_hours', 'Tutorial h/week')}
        {numIn('lec_sections', 'Lecture sections')}
        {numIn('lab_sections', 'Lab sections')}
        {numIn('tut_sections', 'Tutorial sections')}
      </div>
      <div className="small muted">Weight: {courseLoad({ ...c, id: 0, teacher_ids: [] }, 'all', data.settings.allocation).load.toFixed(2)} h</div>
      {err && <div className="alert error">{err}</div>}
      <div className="between">
        {onDelete ? (
          <button className="btn sm danger" onClick={onDelete}>
            Delete
          </button>
        ) : (
          <span />
        )}
        <button
          className="btn primary"
          onClick={async () => {
            try {
              await onSave();
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

// ---------------- Import & export ----------------
export function ImportExport() {
  const { data, reload } = useAlloc();
  const a = data.settings.allocation;
  return (
    <div className="stack-lg" style={{ maxWidth: 900 }}>
      <ImportCard
        kind="teachers"
        title="1. Teachers"
        text="A teacher list with Name, Department, Degree, Specialization, Years of Experience, Status, Courses taught before, and the other loads (Research, Position, HDP, Batch/Project Advisor, QA Committee). Existing names are updated, not duplicated. Column order does not matter."
        template="teachers"
        onDone={reload}
      />
      <ImportCard
        kind="courses"
        title={`2. Courses to allocate (${a.academicYear} · ${a.semester})`}
        text="The department's course offering sheet (Ins. Name, Course Title, Students Dep.t, # of Students, Class Year, Sem.r, Cr. Hr., Hours for, No. of Sections) or the course list template. Courses go into the allocation round; importing again updates them."
        template="courses"
        withAssign
        onDone={reload}
      />
      <ImportCard
        kind="history"
        title="3. Past course offerings (teaching history)"
        text="Import an earlier semester's course offering: each instructor's courses are added to their “courses taught before”, and their Research / Position / HDP / Advisor / QA loads are copied to their profile. No courses are created."
        onDone={reload}
      />
      <div className="card stack">
        <h2>Export the allocation</h2>
        <p className="small muted">
          A workbook in the course offering layout (one sheet per department: No., Ins. Name, Course Title, Students Dep.t, # of Students, Class Year, Sem.r, Cr. Hr.,
          Hours for, No. of Sections, Research, Position, HDP, Bach A., Project A., QA. Committee, Sum, Total Load, Over Load — with formulas), plus Load Summary,
          Course Choices and Not Allocated sheets.
        </p>
        <a className="btn primary" href="/api/admin/allocation/export">
          ⬇ Course allocation workbook
        </a>
      </div>
    </div>
  );
}

function ImportCard({ kind, title, text, template, withAssign, onDone }: { kind: string; title: string; text: string; template?: string; withAssign?: boolean; onDone: () => Promise<void> }) {
  const { data } = useAlloc();
  const [file, setFile] = useState<File | null>(null);
  const [dept, setDept] = useState('');
  const [assign, setAssign] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="card stack">
      <div className="between">
        <h2>{title}</h2>
        {template && (
          <a className="btn xs" href={`/api/admin/allocation/template?kind=${template}`}>
            ⬇ Blank template
          </a>
        )}
      </div>
      <p className="small muted">{text}</p>
      <input type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <div className="row">
        <label className="row small">
          Department (when the file doesn&apos;t say):
          <select className="select sm" style={{ width: 'auto' }} value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">From the file</option>
            {data.settings.departments.map((d) => (
              <option key={d.code}>{d.code}</option>
            ))}
          </select>
        </label>
        {withAssign && (
          <label className="row small">
            <input type="checkbox" checked={assign} onChange={(e) => setAssign(e.target.checked)} /> Use the instructors in the file as draft allocations
          </label>
        )}
      </div>
      {err && <div className="alert error small">{err}</div>}
      {msg && <div className="alert ok small">{msg}</div>}
      <button
        className="btn primary"
        style={{ alignSelf: 'flex-start' }}
        disabled={!file || busy}
        onClick={async () => {
          if (!file) return;
          setBusy(true);
          setErr('');
          setMsg('');
          try {
            const fd = new FormData();
            fd.append('file', file);
            fd.append('kind', kind);
            if (dept) fd.append('department', dept);
            if (assign) fd.append('assign', '1');
            const res = await fetch('/api/admin/allocation/import', { method: 'POST', body: fd });
            const j = await res.json();
            if (!res.ok) throw new Error(j.error || 'Import failed');
            setMsg(
              kind === 'teachers'
                ? `Added ${j.added} teacher(s), updated ${j.updated}.`
                : kind === 'history'
                  ? `Updated the teaching history of ${j.teachers} teacher(s).`
                  : `Added ${j.courses} course(s), updated ${j.updated}${j.assigned ? `, ${j.assigned} draft allocation(s)` : ''}.` +
                    (j.problems?.length ? ` Notes: ${j.problems.join('; ')}` : ''),
            );
            await onDone();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Importing…' : 'Import'}
      </button>
    </div>
  );
}

// ---------------- Auto-allocate ----------------
export function AutoAllocate({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, act, toast } = useAlloc();
  const result = useMemo(
    () => (open ? autoAllocate({
            settings: data.settings.allocation,
            courses: data.courses,
            teachers: data.teachers,
            choices: data.choices,
            allocations: data.allocations,
            submissions: data.submissions,
          }) : null),
    [open, data],
  );
  const [skip, setSkip] = useState<Set<number>>(new Set());
  useEffect(() => setSkip(new Set()), [open]);
  if (!result) return null;
  const chosen = result.proposals.filter((p) => !skip.has(p.course.id));
  return (
    <Modal open={open} onClose={onClose} title="Auto-allocate (suggestions)" wide>
      <div className="stack">
        <p className="small muted">
          Each course still open goes to the best fit among the teachers who chose it: their choice number first, then taught before, degree, experience and load
          room. Nobody is taken over {data.settings.allocation.standardLoad} + {data.settings.allocation.maxOverload} h. Courses already allocated are kept. Untick
          any you don&apos;t want; you can change everything afterwards.
        </p>
        {result.proposals.length ? (
          <div className="table-wrap" style={{ maxHeight: '50vh' }}>
            <table className="t">
              <thead>
                <tr>
                  <th></th>
                  <th>Course</th>
                  <th>Suggested teacher</th>
                  <th>Why</th>
                  <th className="num">Load after</th>
                  <th>Others who chose it</th>
                </tr>
              </thead>
              <tbody>
                {result.proposals.map((p) => (
                  <tr key={p.course.id} className={skip.has(p.course.id) ? 'dim' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        checked={!skip.has(p.course.id)}
                        onChange={(e) => {
                          const n = new Set(skip);
                          if (e.target.checked) n.delete(p.course.id);
                          else n.add(p.course.id);
                          setSkip(n);
                        }}
                      />
                    </td>
                    <td className="small">
                      <b>{p.course.name}</b>
                      <div className="tiny faint">
                        {classLabel(p.course)} · Year {p.course.year_of_study}
                      </div>
                    </td>
                    <td className="small bold">
                      {p.teacher.name}
                      {p.part !== 'all' && <div className="tiny faint">{partLabel(p.part)}</div>}
                    </td>
                    <td className="tiny">{p.reasons.join(' · ')}</td>
                    <td className="num" style={{ color: p.loadAfter > data.settings.allocation.standardLoad ? 'var(--warn)' : undefined }}>
                      {p.loadAfter.toFixed(1)}
                    </td>
                    <td className="tiny">{p.others.map((o) => `${o.name} (${o.why})`).join(', ') || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="alert info small">No suggestions: every course is allocated, or nobody chose the open ones.</div>
        )}
        {result.leftOver.length > 0 && (
          <div className="stack" style={{ gap: 4 }}>
            <h3>Still open after this ({result.leftOver.length})</h3>
            <ul className="small" style={{ margin: 0 }}>
              {result.leftOver.map((l) => (
                <li key={l.course.id}>
                  <b>{l.course.name}</b> ({classLabel(l.course)} Y{l.course.year_of_study}) — {l.why}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!chosen.length}
            onClick={async () => {
              await act({ action: 'applyProposals', items: chosen.map((p) => ({ courseId: p.course.id, teacherId: p.teacher.id, part: p.part })) });
              toast(`${chosen.length} draft allocation(s) added`);
              onClose();
            }}
          >
            Apply {chosen.length} suggestion{chosen.length === 1 ? '' : 's'}
          </button>
        </div>
        <p className="tiny muted">Priority points: {[1, 2, 3].map((n) => ordinal(n)).join(' / ')} choice = 40 / 28 / 18.</p>
      </div>
    </Modal>
  );
}
