'use client';

import { useMemo, useState } from 'react';
import { latestChoices, ordinal } from '@/lib/allocation';
import { fmtDate } from '@/lib/client';
import type { ChoiceSubmission } from '@/lib/types';
import { useAlloc } from './AllocationApp';

const EVENT_LABEL: Record<string, string> = {
  first_pin: 'First send · PIN created',
  submit: 'Sent with PIN',
  edit: 'Changed with PIN',
  edit_after_confirm: 'Changed with PIN after you confirmed — waiting',
  request: 'Sent WITHOUT PIN (request)',
  pin_fail: 'Wrong PIN',
  blocked: 'Blocked',
  register: 'Added own name',
  admin_accept: 'Admin: used this set',
  admin_reject: 'Admin: rejected a set',
  admin_reset_pin: 'Admin: PIN reset',
  admin_reset_limit: 'Admin: allowed more sends',
};

/**
 * Who sent what, when and from which device. Requests sent without the PIN wait here until the department
 * calls the teacher and confirms; nothing a request contains counts before that.
 */
export function SubmissionsLog() {
  const { data, act, toast } = useAlloc();
  const a = data.settings.allocation;
  const [show, setShow] = useState<'attention' | 'all' | 'log'>('attention');
  const courseName = useMemo(() => new Map(data.courses.map((c) => [c.id, c.name])), [data.courses]);
  const teacherName = useMemo(() => new Map(data.teachers.map((t) => [t.id, t.name])), [data.teachers]);
  const used = useMemo(() => new Set(latestChoices(data.choices, data.submissions).map((c) => c.submission)), [data]);

  const byTeacher = useMemo(() => {
    const m = new Map<number, ChoiceSubmission[]>();
    for (const s of data.submissions) m.set(s.teacher_id, [...(m.get(s.teacher_id) ?? []), s]);
    return [...m.entries()].map(([id, subs]) => {
      const fails = data.events.filter((e) => e.teacher_id === id && e.kind === 'pin_fail').length;
      const devices = new Set(subs.map((s) => s.device).filter(Boolean));
      const pending = subs.filter((s) => s.status === 'pending').length;
      const flags: string[] = [];
      if (pending) flags.push(`${pending} waiting for confirmation`);
      if (subs.length > 1) flags.push(`${subs.length} sends`);
      if (devices.size > 1) flags.push(`${devices.size} different devices`);
      if (fails) flags.push(`${fails} wrong PIN${fails > 1 ? 's' : ''}`);
      if (subs.filter((s) => s.kind !== 'admin').length >= a.maxSubmissions) flags.push('limit reached');
      return { id, subs: subs.sort((x, y) => +new Date(y.created_at) - +new Date(x.created_at)), flags, pending };
    });
  }, [data, a.maxSubmissions]);

  const attention = byTeacher.filter((t) => t.flags.length);
  const list = show === 'attention' ? attention : byTeacher;
  const choicesOf = (sid: string) =>
    data.choices
      .filter((c) => c.submission === sid)
      .sort((x, y) => x.priority - y.priority)
      .map((c) => `${ordinal(c.priority)} ${courseName.get(c.course_id) ?? '?'}`);

  return (
    <div className="stack">
      <div className="kpis">
        <div className="card kpi">
          <div className="v" style={{ color: byTeacher.some((t) => t.pending) ? 'var(--warn)' : undefined }}>
            {data.submissions.filter((s) => s.status === 'pending').length}
          </div>
          <div className="l">sent without PIN — call to confirm</div>
        </div>
        <div className="card kpi">
          <div className="v">{byTeacher.filter((t) => t.subs.length > 1).length}</div>
          <div className="l">names sent more than once</div>
        </div>
        <div className="card kpi">
          <div className="v">{data.events.filter((e) => e.kind === 'pin_fail').length}</div>
          <div className="l">wrong PIN attempts</div>
        </div>
        <div className="card kpi">
          <div className="v">{data.teachers.filter((t) => t.pin_set).length}</div>
          <div className="l">names protected with a PIN</div>
        </div>
      </div>
      <div className="filters">
        <select className="select sm" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
          <option value="attention">Needs a call / check ({attention.length})</option>
          <option value="all">All names that sent choices ({byTeacher.length})</option>
          <option value="log">Full event log</option>
        </select>
        <span className="small muted">
          Each name may send {a.maxSubmissions} times. Sets sent without the PIN never count until you choose <b>Use this set</b>.
        </span>
      </div>

      {show === 'log' ? (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>When</th>
                <th>Name</th>
                <th>What</th>
                <th>Detail</th>
                <th>Device · IP</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.id}>
                  <td className="small">{fmtDate(e.created_at)}</td>
                  <td className="small bold">{e.teacher_id ? teacherName.get(e.teacher_id) ?? '?' : '–'}</td>
                  <td>
                    <span className={`badge ${/fail|blocked|request/.test(e.kind) ? 'warn' : /admin/.test(e.kind) ? 'info' : 'neutral'}`}>{EVENT_LABEL[e.kind] ?? e.kind}</span>
                  </td>
                  <td className="small" style={{ maxWidth: 380 }}>
                    {e.detail}
                  </td>
                  <td className="tiny faint">
                    {e.device || '–'} · {e.ip || '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        list.map((t) => {
          const prof = data.teachers.find((x) => x.id === t.id);
          return (
            <div key={t.id} className="card stack" style={{ padding: 12 }}>
              <div className="between">
                <div>
                  <span className="bold">{teacherName.get(t.id)}</span> <span className="small muted">{prof?.department}</span>{' '}
                  {prof?.pin_set ? <span className="badge ok">PIN set</span> : <span className="badge neutral">no PIN</span>}
                  <div className="row" style={{ gap: 4, marginTop: 4 }}>
                    {t.flags.map((f) => (
                      <span key={f} className="badge warn">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    className="btn xs"
                    onClick={async () => {
                      if (!window.confirm(`Allow ${teacherName.get(t.id)} to send again (the count starts over)?`)) return;
                      await act({ action: 'allowMore', teacherId: t.id });
                      toast('More sends allowed');
                    }}
                  >
                    Allow more sends
                  </button>
                  {prof?.pin_set && (
                    <button
                      className="btn xs danger"
                      onClick={async () => {
                        if (!window.confirm(`Reset the PIN of ${teacherName.get(t.id)}? Their next send creates a new PIN. Do this only after confirming who they are.`)) return;
                        await act({ action: 'resetPin', teacherId: t.id });
                        toast('PIN reset');
                      }}
                    >
                      Reset PIN
                    </button>
                  )}
                </div>
              </div>
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Sent</th>
                      <th>How</th>
                      <th>Choices</th>
                      <th>Phone · reason</th>
                      <th>Device · IP</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.subs.map((s) => (
                      <tr key={s.id} className={s.status === 'rejected' ? 'dim' : ''}>
                        <td className="small">{fmtDate(s.created_at)}</td>
                        <td>
                          {s.kind === 'request' ? <span className="badge warn">without PIN</span> : <span className="badge ok">with PIN</span>}
                        </td>
                        <td className="small">
                          {choicesOf(s.id).map((x) => (
                            <div key={x}>{x}</div>
                          ))}
                        </td>
                        <td className="small">
                          {s.contact || '–'}
                          {s.reason && <div className="tiny muted">{s.reason}</div>}
                        </td>
                        <td className="tiny faint">
                          {s.device || '–'}
                          <div>{s.ip || '–'}</div>
                        </td>
                        <td>
                          {used.has(s.id) ? (
                            <span className="badge info">Counts</span>
                          ) : (
                            <span className={`badge ${s.status === 'pending' ? 'warn' : s.status === 'rejected' ? 'error' : 'neutral'}`}>
                              {s.status === 'pending' ? 'waiting' : s.status === 'active' ? 'older' : s.status}
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                            {!used.has(s.id) && s.status !== 'rejected' && (
                              <button
                                className="btn xs primary"
                                onClick={async () => {
                                  await act({ action: 'acceptSubmission', id: s.id });
                                  toast('This set now counts');
                                }}
                              >
                                Use this set
                              </button>
                            )}
                            {s.status !== 'rejected' && (
                              <button
                                className="btn xs"
                                onClick={async () => {
                                  await act({ action: 'rejectSubmission', id: s.id });
                                  toast('Rejected');
                                }}
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })
      )}
      {show !== 'log' && !list.length && <div className="card small muted">Nothing needs checking.</div>}
    </div>
  );
}
