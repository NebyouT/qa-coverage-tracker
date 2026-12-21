import ExcelJS from 'exceljs';
import { query } from '@/lib/db';
import { bad, fail, ok, requireAdmin } from '@/lib/http';
import { clean, courseKey, nameKey } from '@/lib/normalize';
import { findCourse, findOrCreateTeacher, getSettings, insertCourse, updateCourse } from '@/lib/repo';
import { assign, getProfile, saveProfile } from '@/lib/allocRepo';
import { detectCourseSheet, parseCourseSheet, parseTeacherSheet, statusFromText, type OfferingRow } from '@/lib/sheetParse';

export const dynamic = 'force-dynamic';

/**
 * kind=teachers  – a teacher list (name, department, degree, experience, specialization, status, loads, past courses)
 * kind=courses   – courses to allocate this round, from a course offering or the course template;
 *                  with assign=1 the instructors in the file become draft allocations
 * kind=history   – a PAST course offering: each instructor's courses are added to "courses taught before",
 *                  and their non-teaching loads (research, position, HDP, advisors, QA) are copied to their profile
 */
export async function POST(req: Request) {
  try {
    await requireAdmin();
    const form = await req.formData();
    const file = form.get('file');
    const kind = String(form.get('kind') ?? '');
    if (!(file instanceof File)) bad('Choose the Excel file first.');
    if (file.size > 10 * 1024 * 1024) bad('File is too large (max 10 MB).');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await file.arrayBuffer()) as any);
    // The "How to fill" sheet of our templates holds instructions, not data.
    const sheetsToRead = wb.worksheets.filter((ws) => !/how to fill|instruction|load summary|course choices|not allocated/i.test(ws.name));
    const settings = await getSettings();
    const round = settings.allocation;
    const formDept = clean(form.get('department'));

    if (kind === 'teachers') {
      let added = 0;
      let updated = 0;
      const problems: string[] = [];
      for (const ws of sheetsToRead) {
        const parsed = parseTeacherSheet(ws);
        for (const r of parsed.rows) {
          const dept = r.department || formDept;
          const before = await query(`select id from teachers where lower(regexp_replace(name, '\\s+', ' ', 'g')) = $1`, [nameKey(r.name)]);
          const t = await findOrCreateTeacher(r.name, dept, 'import');
          const p = (await getProfile(t.id))!;
          const past = new Set(p.past_courses.split('\n').map((x) => x.trim()).filter(Boolean));
          r.pastCourses.forEach((x) => past.add(x));
          await saveProfile(t.id, {
            ...p,
            department: dept || p.department,
            degree: r.degree || p.degree,
            experience: r.experience ?? p.experience,
            specialization: r.specialization || p.specialization,
            status: r.status || p.status,
            past_courses: [...past].join('\n'),
            research: r.loads.research ?? p.research,
            position_load: r.loads.position ?? p.position_load,
            hdp: r.loads.hdp ?? p.hdp,
            batch_advisor: r.loads.batch ?? p.batch_advisor,
            project_advisor: r.loads.project ?? p.project_advisor,
            qa_committee: r.loads.qa ?? p.qa_committee,
            max_load: r.maxLoad ?? p.max_load,
            notes: r.notes || p.notes,
          });
          if (before.length) updated++;
          else added++;
        }
        problems.push(...parsed.problems.map((x) => `${ws.name}: ${x}`));
      }
      if (!added && !updated) bad(problems[0] ?? 'No teachers found. The sheet needs a "Name" column.');
      return ok({ kind, added, updated, problems: problems.slice(0, 20) });
    }

    // courses or history: course sheets (offering or template)
    const sheets = sheetsToRead.filter((ws) => detectCourseSheet(ws));
    if (!sheets.length) bad('No course sheet found. It needs "Course Title" and "Class Year" columns (or the course offering layout).');
    let courses = 0;
    let updated = 0;
    let assigned = 0;
    let teachersTouched = 0;
    const problems: string[] = [];

    // Preview: show what the file contains without saving anything.
    if (form.get('preview') === '1') {
      return ok({
        preview: sheets.map((ws) => {
          const p = parseCourseSheet(ws, settings.departments);
          return {
            sheet: ws.name,
            format: p.format,
            academicYear: p.academicYear,
            semester: p.semester,
            department: formDept || p.department,
            courses: p.rows.length,
            staff: p.staff.map((s) => ({
              name: s.name,
              rank: s.rank,
              courses: s.rows.map((r) => r.title),
              sums: s.rows.map((r) => r.sum),
              total: s.total,
              overload: s.overload,
              stdLoad: s.stdLoad,
              extra: s.extra,
              status: s.statusText,
              remark: s.remark,
            })),
            rows: p.rows.map((r) => ({ ...r })),
            problems: p.problems,
          };
        }),
      });
    }

    for (const ws of sheets) {
      const p = parseCourseSheet(ws, settings.departments);
      problems.push(...p.problems.map((x) => `${ws.name}: ${x}`));
      const sheetDept = formDept || p.department;

      if (kind === 'history') {
        // Each instructor block (also staff listed without courses, e.g. on leave).
        for (const s of p.staff) {
          const t = await findOrCreateTeacher(s.name, sheetDept || s.rows[0]?.dept || '', 'import');
          const prof = (await getProfile(t.id))!;
          const past = new Set(prof.past_courses.split('\n').map((x) => x.trim()).filter(Boolean));
          const keys = new Set([...past].map((x) => courseKey('', x)));
          for (const r of s.rows) if (!keys.has(courseKey('', r.title))) past.add(r.title);
          // Loads may be written on any of the teacher's rows: add them up.
          const total = (k: keyof OfferingRow['loads']) => {
            const v = s.rows.map((r) => r.loads[k]).filter((x): x is number => x !== null);
            return v.length ? Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100 : null;
          };
          const status = statusFromText(s.statusText);
          // A teacher from another department who teaches one of this department's courses: only record the
          // courses as taught before; their status and loads belong to their own department's sheet.
          if (prof.department && sheetDept && prof.department !== sheetDept) {
            await saveProfile(t.id, { ...prof, past_courses: [...past].join('\n') });
            teachersTouched++;
            continue;
          }
          await saveProfile(t.id, {
            ...prof,
            past_courses: [...past].join('\n'),
            rank: s.rank || prof.rank,
            research: total('research') ?? prof.research,
            position_load: total('position') ?? prof.position_load,
            hdp: total('hdp') ?? prof.hdp,
            batch_advisor: total('batch') ?? prof.batch_advisor,
            project_advisor: total('project') ?? prof.project_advisor,
            qa_committee: total('qa') ?? prof.qa_committee,
            other_load: s.rows.length ? s.extra : prof.other_load,
            std_load: s.stdLoad ?? prof.std_load,
            status: status || prof.status,
            notes: [s.remark, s.statusText && !status ? s.statusText : ''].filter(Boolean).join(' · ') || prof.notes,
          });
          teachersTouched++;
        }
        continue;
      }

      // kind === 'courses': the courses of this allocation round
      for (const r of p.rows) {
        const department = r.dept || sheetDept;
        if (!department) {
          problems.push(`${ws.name} row ${r.row}: department unknown — choose it in the import box`);
          continue;
        }
        const studentDept = r.studentDept && r.studentDept !== department ? r.studentDept : '';
        const labHours = r.hours[1];
        const fields = {
          academic_year: round.academicYear,
          semester: round.semester,
          department,
          student_dept: studentDept,
          section: r.section,
          year_of_study: r.year!,
          batch: r.batch,
          code: r.code,
          name: r.title,
          crhr: r.crhr,
          students: r.students,
          lec_hours: r.hours[0],
          lab_hours: labHours,
          tut_hours: r.hours[2],
          lec_sections: r.sections[0],
          lab_sections: r.sections[1],
          tut_sections: r.sections[2],
          curriculum_semester: r.sem,
          has_lab: (labHours ?? 0) > 0,
          total_lab_sessions: (labHours ?? 0) > 0 ? settings.weeksPerSemester : null,
          source: 'import',
        };
        const existing = await findCourse({ ...fields, student_dept: studentDept, section: r.section });
        let id: number;
        if (existing) {
          const { id: eid, teacher_ids, ...rest } = existing;
          void teacher_ids;
          // Only what the file actually gives replaces the course's values; batch, code, chapters and lab sessions
          // set in the app (e.g. on the Export tab) are kept when the file leaves them empty.
          const keep = <T,>(fromFile: T | null | undefined | '', current: T) => (fromFile === null || fromFile === undefined || fromFile === '' ? current : fromFile);
          await updateCourse(eid, {
            ...rest,
            year_of_study: fields.year_of_study,
            name: fields.name || rest.name,
            code: keep(fields.code, rest.code),
            batch: keep(fields.batch, rest.batch),
            crhr: keep(fields.crhr, rest.crhr),
            students: keep(fields.students, rest.students),
            lec_hours: keep(fields.lec_hours, rest.lec_hours),
            lab_hours: keep(fields.lab_hours, rest.lab_hours),
            tut_hours: keep(fields.tut_hours, rest.tut_hours),
            lec_sections: keep(fields.lec_sections, rest.lec_sections),
            lab_sections: keep(fields.lab_sections, rest.lab_sections),
            tut_sections: keep(fields.tut_sections, rest.tut_sections),
            curriculum_semester: keep(fields.curriculum_semester, rest.curriculum_semester),
            has_lab: fields.lab_hours === null ? rest.has_lab : fields.has_lab,
            total_lab_sessions: fields.has_lab ? (rest.total_lab_sessions ?? fields.total_lab_sessions) : fields.lab_hours === null ? rest.total_lab_sessions : null,
          });
          id = eid;
          updated++;
        } else {
          id = await insertCourse(fields);
          courses++;
        }
        if (form.get('assign') === '1' && r.instructor) {
          const t = await findOrCreateTeacher(r.instructor, department, 'import');
          await assign(id, t.id, 'all', 'import');
          assigned++;
        }
      }
    }
    return ok({ kind, courses, updated, assigned, teachers: teachersTouched, problems: problems.slice(0, 20) });
  } catch (e) {
    return fail(e);
  }
}
