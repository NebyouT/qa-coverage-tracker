# QA Course Coverage Tracker

A small web app that replaces passing the Excel workbook around. Teachers and students get a link,
tap a few numbers, and the QA team sees one consolidated report, with the same formulas and status
bands as `QA_Course_Coverage_Report.xlsx`, and exports it back to Excel.

| Link | Who | What they do |
|---|---|---|
| `/teacher` | Teachers | Tap their name → their courses → tap chapters/labs covered → Submit |
| `/student` | Students | Name, department, year, semester → tap chapters covered per course → Submit |
| `/admin` | QA team (password) | Review, verify, fix duplicates, manage teachers & courses, export Excel |

No login for teachers or students. Every submission is kept, and the admin decides what counts.

## Course allocation (`/course-selection` + Admin → Course allocation)

Teachers choose the courses they want to teach; the department allocates them with the loads of the course offering sheet.

**Teacher page** `/course-selection`: find your name (or add it) → confirm degree, years of experience,
specialization and courses taught before → rank the courses on offer: **1st, 2nd, 3rd** (more can be added), per course
"Lecture + lab / Lecture only / Lab only", with a live estimate of the weekly load. Sending again saves a new set; the
newest one counts. Once the admin publishes results, the teacher sees the courses given to them.

**Admin → Course allocation** (switch at the top of /admin):

| Tab | What it shows |
|---|---|
| Overview | teachers who responded, courses nobody chose, clashes (several 1st choices), allocated count, teachers over load; courses per department → year → curriculum semester, and each department's load vs. what its teachers can give |
| By course | per course: everyone who chose it with their choice number, degree, experience, taught-before, load now → after, and a fit score; allocate with one click (or anyone else) |
| By teacher | per teacher: profile, ranked choices, allocated courses, course load, lab hours, other loads, total and over load |
| Matrix | teachers × courses with the choice number in each cell; click a cell to allocate or remove |
| Course list | the courses of the round with their weight (load) |
| Import & export | teacher list, courses (course offering or template), past offerings as teaching history; blank templates; allocation export |
| Settings | allocation round, deadline, standard load (12), allowed overload, lab/tutorial factors (0.67), choices asked, on/off switches for QA and allocation |

**Pages:** `/` is the course-selection start page (mobile first). QA coverage reporting lives at `/qa`
(`/teacher`, `/student`) and is **switched off** for now — turn it on in Admin → Course allocation → Settings → Parts of
the system. The admin (`/admin`) is not linked from any page and is hidden from search engines.

**PIN lock and log:** a teacher's first send creates a 4-digit PIN (stored as a salted hash). Seeing or changing the
choices later needs the PIN; 5 wrong PINs in 15 minutes block that name for a while. Without the PIN ("I forgot my PIN /
someone else used my name") a new set can be sent as a **request**: it never replaces the PIN-confirmed choices until
the admin chooses *Use this set* after calling the teacher. Each name may send 3 times per round (Settings); after that
the page asks them to write in the Telegram group. *Submissions & log* shows every send with time, device and IP, wrong
PINs and requests, with *Use this set*, *Reject*, *Reset PIN* and *Allow more sends*.

**Excel layouts:** course offerings in the SE layout ("Ins. Name … Sum, Total Load, Over Load") and the IT layout
("# | Name | (title) | Dep't | … | Sum | G. Total | O. Load | Remark") are both read, including staff with no courses,
leave status, academic rank ("Name(Assist. Professor)"), each teacher's standard load (O. Load = G. Total − 9 or − 12)
and extra hours added to the total ("+6"). The allocation export is written in the IT layout with the same formulas;
re-reading an export of the IT file gives the same totals for every teacher (one hand-typed Sum value in that file excepted).

**Load rules** (from the department's course offering sheet, verified against it):
course load = lecture h × lecture sections + 0.67 × (lab h × lab sections + tutorial h × tutorial sections);
teacher total = course loads + Research + Position + HDP + Batch advisor + Project advisor + QA committee;
over load = total − 12. (Abrahim A.: 6.69 + 6.02 + 3 + 1.34 = 17.05, over load 5.05 — same as the sheet.)

**Auto-allocate** makes draft suggestions you can untick: courses with the fewest candidates first; each goes to the
best fit among those who chose it (1st/2nd/3rd choice = 40/28/18 points, taught before +15, degree, experience, load
room) without passing the standard load + allowed overload; teachers on study leave are skipped. **Finalize** marks
the allocation final and makes each course's teachers in QA reporting match it.

**Export** gives the allocation in the course offering layout (one sheet per department, with Sum / Total Load /
Over Load formulas) plus Load Summary, Course Choices and Not Allocated sheets.

## How the data flows

1. **Admin sets up once per semester**
   - *Teachers tab* → paste the staff list (`Name, Dept` per line).
   - *Courses tab* → **Import Excel**. The file type is detected automatically:
     - **Course offering** (e.g. `SE - 2019 E.C SEM - I Course Offering.xlsx`): adds the lecturers, the courses with their
       class/section (`IE [Sec 1]` → class IE, Sec 1), number of students, credit hours, lecture/lab/tutorial hours and
       sections, and who teaches what. Year and semester come from the title row. Re-importing updates instead of duplicating.
     - **QA report workbook** (`QA_Course_Coverage_Report.xlsx`): adds courses and, if ticked, their progress.
   - Or **Paste list** from Excel, or add courses one by one. Teachers can also add their own name and courses ("Other").
   - *Overview* → set the **reporting period** (e.g. `2019 E.C. · Semester I · Mid-term`) and copy the two links to Telegram.
2. **Teachers** open the link, tap their name (remembered on the phone), add their 2–3 courses once,
   then for each course tap *chapters covered* and *labs done*. Quick-note chips replace typing.
   The live result (coverage %, performance rate, status) is shown before they submit.
3. **Students** pick department/year/semester, see the courses for their class and tap how many chapters were covered.
4. **Admin reviews**
   - *Course report* = one row per course (like the `QA_Report` sheet) with checks:
     - `Duplicate`: the same course was reported more than once
     - `Students say X ch, teacher Y`: students' median differs by ≥ 2 chapters (adjustable)
     - `Incomplete` / `Lab data missing` / `No teacher report` / `New course added by teacher`
   - Click a course to **Verify / Reject / Edit / Delete** each submission. The report uses the newest
     *verified* submission, otherwise the newest one.
   - *Teachers* tab = per-teacher summary (courses, reported, average performance). Click to filter.
   - **Export Excel** → `QA_Report` (same columns as the template + Instructor, student median, flags),
     `By_Teacher`, `Summary`, `Teacher_Submissions`, `Student_Submissions`.

Performance rate = Lecture % × 70% + Lab % × 30% (lecture only when there is no lab). Weights, status bands,
departments, years and quick notes are editable in *Settings*.

**Export (Admin → Export):** the default file is the QA team's `QA_Course_Coverage_Report.xlsx`, filled in place:
same 5 sheets, columns A–X, formulas, drop-downs, colours and charts (template in `templates/`, embedded by
`node scripts/embed-template.mjs`). One row per course from row 6. Formula columns keep their formulas and also carry the
computed result, so a system that reads values without recalculating gets correct numbers. The Export tab checks first
that every row has a course code and batch (the workbook's Data Check needs them) and lets you fill them in place.
A separate **Detailed workbook** holds every submission, student agreement and answers for the QA team (not for import).

**First report is kept:** when a course is reported again, the new report is stored next to the first one and never
replaces it. The report and export use the one you choose (*Use this one*), otherwise the first one sent.
*Duplicates* lists every entry added more than once: same course reported again, same student name reporting the
same course again, the same course listed twice, and same or similar teacher names.

**Student check:** each student's report is compared with the teacher's (chapters within 1, lab sessions of the
student's own lab section within 2, same yes/no answers). The course report shows "N of M students agree" and, per
student, what differs.

**Built-in course list:** `lib/seed.ts` holds the 2019 E.C. Semester I list (22 SE courses with their lecturers from the
course offering, plus 13 IT courses from the QA workbook). It is loaded automatically into a new or upgraded database, so
the teacher and student pages are never empty. *Courses → Load built-in list* adds anything missing again. To change the
list, edit `lib/seed.ts` or use the Courses tab.

**Yes / No questions:** teachers and students answer the same questions for every course: quiz, assignment, mid-exam,
and lab class (lab courses only). The course report shows the teacher's answer next to the students' count and flags
it when most students disagree. Wording and questions are editable in *Settings*.

**Labs and tutorials (from the course offering):** a course with lab hours is a lab course, so the teacher is not asked.
"Lab sessions planned" starts at the number of teaching weeks (16, in *Settings*). When a course has several lab sections,
the teacher taps sessions done per section; the lab % uses their average and sections far apart are flagged. Courses
with tutorial hours get an optional "tutorial sessions done" question (shown in the report, not in the score).

## Run it on your computer

Requires Node.js 20+.

```bash
npm install
npm run dev
```

Open http://localhost:3000. Admin password locally is `admin`.
Data is stored in `./.data` (an embedded Postgres), with nothing to install. Delete that folder to start fresh.

## Put it online (GitHub + Vercel, free tier)

1. **Push to GitHub**
   ```bash
   git init
   git add .
   git commit -m "QA coverage tracker"
   git branch -M main
   git remote add origin https://github.com/<you>/qa-coverage-tracker.git
   git push -u origin main
   ```
2. **Import in Vercel**: vercel.com → *Add New… → Project* → pick the repo → *Deploy* (no settings needed).
3. **Add the database**: in the project, open *Storage → Create Database → Neon (Postgres)* → connect it to the project.
   This sets `DATABASE_URL` automatically. Tables are created on first use.
4. **Set the admin password**: *Settings → Environment Variables* → add `ADMIN_PASSWORD` = your password.
5. *Deployments → … → Redeploy*. Open `https://<your-app>.vercel.app/admin`.

## Project layout

```
app/
  page.tsx               landing page (teacher / student)
  teacher/TeacherFlow.tsx teacher reporting UI
  student/StudentFlow.tsx student reporting UI
  admin/                 dashboard (tabs/*.tsx)
  api/public/*           bootstrap, teacher submit, student submit (no auth)
  api/admin/*            admin data & actions, Excel import/export, login
lib/
  scoring.ts             coverage %, performance rate, status (same rules as Excel)
  consolidate.ts         one row per course, duplicate & student-gap checks, summaries
  normalize.ts           fixes "semester ll", "2019E.C", code spacing, etc.
  db.ts / repo.ts        Postgres (Neon in production, PGlite locally)
  defaults.ts            default settings copied from the workbook's Settings sheet
```

## Notes

- Teacher and student links are open by design. Turn them off in *Overview* (“Teachers can report” /
  “Students can report”) between reporting rounds.
- Students' answers never overwrite teacher numbers. They are only used to flag gaps.
- The phone remembers the teacher's name and the student's class (localStorage), so a repeat report is 2–3 taps.
