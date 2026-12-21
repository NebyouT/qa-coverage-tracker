import Link from 'next/link';
import { getSettings } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export default async function Home() {
  // Show only the parts of the system that are switched on (Admin → Course allocation → Settings).
  let modules = { qa: true, allocation: true };
  let round = '';
  try {
    const s = await getSettings();
    modules = s.modules;
    round = s.allocation.open ? `${s.allocation.academicYear} · ${s.allocation.semester}` : '';
  } catch {
    /* database not reachable: show everything */
  }
  return (
    <main className="wrap">
      <div className="stack-lg" style={{ paddingTop: 32 }}>
        <div className="stack" style={{ alignItems: 'center', textAlign: 'center' }}>
          <div className="logo" style={{ width: 56, height: 56, borderRadius: 16, fontSize: '1.2rem' }}>QA</div>
          <h1>School of Computing</h1>
          <p className="muted">Teaching allocation and course coverage reporting.</p>
        </div>
        {modules.allocation && (
          <Link href="/course-selection" className="card role-card">
            <span className="icon">📋</span>
            <span className="grow">
              <h2>Choose the courses you want to teach</h2>
              <span className="muted small">Teachers: rank your 1st, 2nd and 3rd choice{round ? ` for ${round}` : ''}</span>
            </span>
            <span className="faint">›</span>
          </Link>
        )}
        {modules.qa && (
          <>
            <Link href="/teacher" className="card role-card">
              <span className="icon">👩‍🏫</span>
              <span className="grow">
                <h2>I am a teacher</h2>
                <span className="muted small">Report chapters and labs covered in your courses</span>
              </span>
              <span className="faint">›</span>
            </Link>
            <Link href="/student" className="card role-card">
              <span className="icon">🎓</span>
              <span className="grow">
                <h2>I am a student</h2>
                <span className="muted small">Report how many chapters your class has covered</span>
              </span>
              <span className="faint">›</span>
            </Link>
          </>
        )}
        <p className="center small">
          <Link href="/admin" className="faint">Admin</Link>
        </p>
      </div>
    </main>
  );
}
