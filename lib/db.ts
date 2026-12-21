import 'server-only';
import path from 'node:path';
import fs from 'node:fs';
import { seedCourses } from './seed';

export type DbRow = Record<string, any>;
type QueryFn = (text: string, params?: unknown[]) => Promise<DbRow[]>;

const SCHEMA = [
  `create table if not exists settings (
     key text primary key,
     value jsonb not null
   )`,
  `create table if not exists teachers (
     id serial primary key,
     name text not null,
     department text not null default '',
     active boolean not null default true,
     created_at timestamptz not null default now()
   )`,
  `create table if not exists courses (
     id serial primary key,
     academic_year text not null,
     semester text not null,
     department text not null,
     year_of_study int not null,
     batch text not null default '',
     code text not null,
     name text not null,
     crhr double precision,
     total_chapters int,
     has_lab boolean not null default false,
     total_lab_sessions int,
     source text not null default 'admin',
     created_at timestamptz not null default now()
   )`,
  `create table if not exists teacher_courses (
     teacher_id int not null references teachers(id) on delete cascade,
     course_id int not null references courses(id) on delete cascade,
     primary key (teacher_id, course_id)
   )`,
  `create table if not exists teacher_reports (
     id serial primary key,
     created_at timestamptz not null default now(),
     academic_year text not null,
     semester text not null,
     report_type text not null,
     teacher_id int references teachers(id) on delete set null,
     teacher_name text not null default '',
     course_id int references courses(id) on delete set null,
     department text not null default '',
     year_of_study int,
     batch text not null default '',
     course_code text not null default '',
     course_name text not null default '',
     crhr double precision,
     total_chapters int,
     chapters_covered int,
     has_lab boolean not null default false,
     total_lab_sessions int,
     labs_covered int,
     tags text not null default '',
     remarks text not null default '',
     review text not null default 'pending',
     device text not null default ''
   )`,
  `create table if not exists student_reports (
     id serial primary key,
     created_at timestamptz not null default now(),
     submission text not null default '',
     academic_year text not null,
     semester text not null,
     report_type text not null,
     student_name text not null,
     department text not null default '',
     year_of_study int,
     course_id int references courses(id) on delete set null,
     course_code text not null default '',
     course_name text not null default '',
     chapters_covered int,
     labs_covered int,
     comment text not null default '',
     review text not null default 'pending',
     device text not null default ''
   )`,
  `create index if not exists teacher_reports_period on teacher_reports (academic_year, semester, report_type)`,
  `create index if not exists student_reports_period on student_reports (academic_year, semester, report_type)`,
  `create index if not exists courses_period on courses (academic_year, semester)`,
];

type Step = string | ((q: QueryFn) => Promise<unknown>);

/** Each entry upgrades the database by one version. Never edit an old entry; add a new one. */
const MIGRATIONS: Step[][] = [
  SCHEMA,
  // v2: course offering details, lab sections, self-registered teachers
  [
    `alter table courses
       add column if not exists student_dept text not null default '',
       add column if not exists section text not null default '',
       add column if not exists students int,
       add column if not exists lec_hours double precision,
       add column if not exists lab_hours double precision,
       add column if not exists tut_hours double precision,
       add column if not exists lec_sections int,
       add column if not exists lab_sections int,
       add column if not exists tut_sections int,
       add column if not exists curriculum_semester text not null default ''`,
    `alter table teachers add column if not exists source text not null default 'admin'`,
    `alter table teacher_reports
       add column if not exists student_dept text not null default '',
       add column if not exists section text not null default '',
       add column if not exists labs_by_section text not null default '',
       add column if not exists tutorials_done int`,
    `alter table teacher_reports alter column labs_covered type double precision`,
  ],
  // v3: yes/no answers (quiz, assignment, mid-exam, lab class) and the built-in course list
  [
    `alter table teacher_reports add column if not exists answers text not null default ''`,
    `alter table student_reports add column if not exists answers text not null default ''`,
    (q) => seedCourses(q),
  ],
  // v4: the lab section a student belongs to
  [`alter table student_reports add column if not exists lab_section int`],
  // v5: course allocation — teacher profiles, ranked course choices, allocations
  [
    `alter table teachers
       add column if not exists degree text not null default '',
       add column if not exists experience int,
       add column if not exists specialization text not null default '',
       add column if not exists status text not null default 'Active',
       add column if not exists past_courses text not null default '',
       add column if not exists research double precision not null default 0,
       add column if not exists position_load double precision not null default 0,
       add column if not exists hdp double precision not null default 0,
       add column if not exists batch_advisor double precision not null default 0,
       add column if not exists project_advisor double precision not null default 0,
       add column if not exists qa_committee double precision not null default 0,
       add column if not exists max_load double precision,
       add column if not exists notes text not null default ''`,
    `create table if not exists course_choices (
       id serial primary key,
       created_at timestamptz not null default now(),
       submission text not null default '',
       teacher_id int not null references teachers(id) on delete cascade,
       course_id int not null references courses(id) on delete cascade,
       priority int not null,
       part text not null default 'all',
       academic_year text not null,
       semester text not null,
       note text not null default '',
       device text not null default ''
     )`,
    `create index if not exists course_choices_round on course_choices (academic_year, semester)`,
    `create table if not exists allocations (
       id serial primary key,
       created_at timestamptz not null default now(),
       course_id int not null references courses(id) on delete cascade,
       teacher_id int not null references teachers(id) on delete cascade,
       part text not null default 'all',
       status text not null default 'draft',
       source text not null default 'manual',
       unique (course_id, teacher_id, part)
     )`,
  ],
  // v6: rank / standard load / other load, PIN lock for course selection, submissions and a log; QA switched off once
  [
    `alter table teachers
       add column if not exists rank text not null default '',
       add column if not exists std_load double precision,
       add column if not exists other_load double precision not null default 0,
       add column if not exists pin_hash text,
       add column if not exists pin_set_at timestamptz,
       add column if not exists limit_reset_at timestamptz`,
    `create table if not exists choice_submissions (
       id text primary key,
       created_at timestamptz not null default now(),
       teacher_id int not null references teachers(id) on delete cascade,
       academic_year text not null,
       semester text not null,
       kind text not null default 'pin',
       status text not null default 'active',
       device text not null default '',
       ip text not null default '',
       user_agent text not null default '',
       contact text not null default '',
       reason text not null default ''
     )`,
    `create table if not exists choice_events (
       id serial primary key,
       created_at timestamptz not null default now(),
       teacher_id int references teachers(id) on delete cascade,
       kind text not null,
       detail text not null default '',
       device text not null default '',
       ip text not null default ''
     )`,
    `create index if not exists choice_events_teacher on choice_events (teacher_id, created_at)`,
    // Choices sent before the PIN existed count as normal submissions.
    `insert into choice_submissions (id, created_at, teacher_id, academic_year, semester, kind, status, device)
       select submission, min(created_at), teacher_id, academic_year, semester, 'pin', 'active', max(device)
       from course_choices where submission <> '' group by submission, teacher_id, academic_year, semester
       on conflict (id) do nothing`,
    `update settings set value = jsonb_set(value, '{modules,qa}', 'false'::jsonb, true) where key = 'config' and value ? 'modules'`,
  ],
  // v7: admin can allow a name more sends
  [`alter table teachers add column if not exists limit_reset_at timestamptz`],
];

const g = globalThis as unknown as { __qaDb?: Promise<QueryFn> };

async function connect(): Promise<QueryFn> {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  let q: QueryFn;
  if (url) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    q = (text, params = []) => sql.query(text, params as any[]) as unknown as Promise<DbRow[]>;
  } else {
    if (process.env.VERCEL) {
      throw new Error('DATABASE_URL is not set. In Vercel open Storage → connect a Neon Postgres database, then redeploy.');
    }
    // Local development: an embedded Postgres stored in ./.data (no install needed).
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.join(process.cwd(), '.data');
    fs.mkdirSync(dir, { recursive: true });
    const db = new PGlite(path.join(dir, 'pglite'));
    q = async (text, params = []) => (await db.query<DbRow>(text, params as any[])).rows;
  }
  // Cold start: find the schema version and apply only the missing migrations.
  const [{ t }] = await q(`select to_regclass('public.settings') as t`);
  let version = 0;
  if (t) {
    const r = await q(`select value from settings where key = 'schema'`);
    version = r[0] ? Number(r[0].value) : 1;
  }
  if (version < MIGRATIONS.length) {
    for (let i = version; i < MIGRATIONS.length; i++) {
      for (const step of MIGRATIONS[i]) await (typeof step === 'string' ? q(step) : step(q));
    }
    await q(
      `insert into settings (key, value) values ('schema', $1::jsonb) on conflict (key) do update set value = excluded.value`,
      [JSON.stringify(MIGRATIONS.length)],
    );
  }
  return q;
}

export async function query<T = DbRow>(text: string, params: unknown[] = []): Promise<T[]> {
  if (!g.__qaDb) {
    g.__qaDb = connect().catch((e) => {
      g.__qaDb = undefined;
      throw e;
    });
  }
  const q = await g.__qaDb;
  return (await q(text, params)) as T[];
}
