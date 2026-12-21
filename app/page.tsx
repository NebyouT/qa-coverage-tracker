import Link from 'next/link';
import { getSettings } from '@/lib/repo';

export const dynamic = 'force-dynamic';

/** Home: course selection for teachers (mobile first). QA reporting has its own page (/qa) when it is switched on. */
export default async function Home() {
  let modules = { qa: false, allocation: true };
  let round = '';
  let open = true;
  let deadline = '';
  let school = 'School of Computing';
  try {
    const s = await getSettings();
    modules = s.modules;
    round = `${s.allocation.academicYear} · ${s.allocation.semester}`;
    open = s.allocation.open;
    deadline = s.allocation.deadline;
    school = s.schoolName;
  } catch {
    /* database not reachable: show the default page */
  }
  return (
    <main className="wrap" style={{ paddingBottom: 48 }}>
      <div className="stack-lg" style={{ paddingTop: 28 }}>
        <div className="stack" style={{ alignItems: 'center', textAlign: 'center', gap: 10 }}>
          <div className="logo" style={{ width: 60, height: 60, borderRadius: 18, fontSize: '1.25rem' }}>
            {school
              .split(/\s+/)
              .filter((w) => /^[A-Z]/.test(w))
              .map((w) => w[0])
              .join('')
              .slice(0, 3) || 'QA'}
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            {school}
          </p>
          <h1 style={{ fontSize: '1.7rem' }}>Course selection</h1>
          {round && <span className="pill">{round}</span>}
        </div>

        {modules.allocation ? (
          <>
            <div className="card stack" style={{ padding: 20 }}>
              <h2>Choose the courses you want to teach</h2>
              <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
                <li>Find your name</li>
                <li>Check your degree, experience and the courses you taught before</li>
                <li>
                  Rank your courses: <b>1st</b>, <b>2nd</b>, <b>3rd</b> (you can add more)
                </li>
                <li>
                  Protect your choices with a <b>4-digit PIN</b> — only you can change them
                </li>
              </ol>
              {open ? (
                <Link href="/course-selection" className="btn primary lg block" style={{ marginTop: 6 }}>
                  Start
                </Link>
              ) : (
                <Link href="/course-selection" className="btn lg block">
                  Selection is closed — see my courses
                </Link>
              )}
              {deadline && open && <p className="small muted center">Deadline: {deadline}</p>}
            </div>
            <p className="small muted center">Takes about 2 minutes on your phone.</p>
          </>
        ) : (
          <div className="alert info">Course selection is not open at the moment.</div>
        )}

        {modules.qa && (
          <Link href="/qa" className="card role-card">
            <span className="icon">📊</span>
            <span className="grow">
              <h2>Course coverage reporting</h2>
              <span className="muted small">For the QA follow-up of teachers and students</span>
            </span>
            <span className="faint">›</span>
          </Link>
        )}
      </div>
    </main>
  );
}
