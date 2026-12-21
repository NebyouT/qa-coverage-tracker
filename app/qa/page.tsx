import type { Metadata } from 'next';
import Link from 'next/link';
import { getSettings } from '@/lib/repo';

export const metadata: Metadata = { title: 'Course coverage reporting' };
export const dynamic = 'force-dynamic';

/** QA course coverage reporting, separate from course selection. */
export default async function QaHome() {
  let on = false;
  try {
    on = (await getSettings()).modules.qa;
  } catch {
    on = true;
  }
  return (
    <main className="wrap">
      <div className="stack-lg" style={{ paddingTop: 32 }}>
        <div className="stack" style={{ alignItems: 'center', textAlign: 'center' }}>
          <div className="logo" style={{ width: 56, height: 56, borderRadius: 16, fontSize: '1.2rem' }}>
            QA
          </div>
          <h1>Course Coverage Reporting</h1>
          <p className="muted">Tell the QA team how far each course has gone. It takes about a minute.</p>
        </div>
        {on ? (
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
        ) : (
          <div className="alert info">Course coverage reporting is switched off at the moment.</div>
        )}
      </div>
    </main>
  );
}
