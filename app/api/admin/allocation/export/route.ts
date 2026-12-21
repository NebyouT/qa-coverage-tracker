import ExcelJS from 'exceljs';
import { fail, requireAdmin } from '@/lib/http';
import { getSettings, listCourses } from '@/lib/repo';
import { listAllocations, listChoices, listProfiles } from '@/lib/allocRepo';
import { listSubmissions } from '@/lib/pinLock';
import { buildView, courseLoad, ordinal, partLabel } from '@/lib/allocation';
import { classLabel } from '@/lib/normalize';

export const dynamic = 'force-dynamic';

const HEAD: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};

/**
 * The allocation as a course offering workbook: one sheet per department in the same layout as
 * "SE - 2019 E.C SEM - I Course Offering.xlsx" (No., Ins. Name, Course Title, Students Dep.t, # of Students, Class Year,
 * Sem.r, Cr. Hr., Hours for Lec/Lab/Tut, No. of Sections Lec/Lab/Tut, Research, Position, HDP, Bach A., Project A.,
 * QA. Committee, Sum, Total Load, Over Load) with live formulas, plus load summary, course choices and unallocated courses.
 */
export async function GET() {
  try {
    await requireAdmin();
    const settings = await getSettings();
    const a = settings.allocation;
    const courses = await listCourses({ academicYear: a.academicYear, semester: a.semester });
    const [teachers, choices, allocations, submissions] = await Promise.all([
      listProfiles(),
      listChoices(a),
      listAllocations(courses.map((c) => c.id)),
      listSubmissions(a),
    ]);
    const view = buildView({ settings: a, courses, teachers, choices, allocations, submissions });
    const lab = a.labFactor;
    const tut = a.tutFactor;
    const semRoman = /II$/.test(a.semester) ? 'II' : 'I';

    const wb = new ExcelJS.Workbook();
    wb.creator = 'QA Coverage Tracker';
    const deptName = (code: string) => settings.departments.find((d) => d.code === code)?.name ?? code;
    // A sheet per department that offers allocated courses (a teacher teaching another department's course appears there too).
    const depts = [...new Set(view.teachers.flatMap((t) => t.assigned.map((x) => x.course?.department || t.teacher.department || '—')))].sort();
    const yearNum = (a.academicYear.match(/\d{4}/) ?? [a.academicYear])[0];
    const semWord = semRoman === 'II' ? 'Second' : 'First';
    const onLeave = (s: string) => /leave/i.test(s);
    // Statuses the offering sheet writes in the O. Load column instead of a number.
    const vText = (s: string) => /leave|requested/i.test(s);

    // One sheet per department, in the department's course offering layout (columns A–W of the IT offering sheet).
    for (const dept of depts) {
      const ws = wb.addWorksheet(`${dept} ${semRoman} Sem~${yearNum}`.slice(0, 31));
      const widths = [5, 24, 40, 18, 7, 6, 7, 6, 6, 6, 6, 6, 6, 6, 6, 8, 9, 8, 11, 8, 9, 9, 40];
      widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
      ws.getCell('B1').value = (settings.institution || settings.schoolName).toUpperCase();
      ws.getCell('B2').value = settings.schoolName.toUpperCase();
      ws.getCell('B3').value = `DEPARTMENT OF ${deptName(dept).toUpperCase()}`;
      ws.getCell('A4').value = `${yearNum} ${semWord} Semester Regular BSC Course Offering`;
      ws.mergeCells('B1:U1');
      ws.mergeCells('B2:U2');
      ws.mergeCells('B3:U3');
      ws.mergeCells('A4:T4');
      for (const r of [1, 2, 3, 4]) {
        const cell = ws.getCell(r === 4 ? 'A4' : `B${r}`);
        cell.font = { bold: true, size: r === 1 ? 13 : 11 };
        cell.alignment = { horizontal: 'center' };
      }

      const h5: Record<string, string> = {
        A: '#', B: 'Name', D: "Dep't", E: 'Class Year', F: 'Semr', G: '# Size', H: 'Hours for', L: 'No. of Sections',
        O: 'HDP', P: 'Position ', Q: 'Project Advsing', R: 'Batch Advisor', S: 'Quality Assurance Committee', T: 'Sum',
        U: 'G. Total', V: 'O. Load', W: 'Remark',
      };
      const h6: Record<string, string> = { H: 'CrHr', I: 'Lec. hr', J: 'Lab.hr', K: 'Tut.hr', L: 'Lec. hr', M: 'Lab. hr', N: 'Tut. hr' };
      for (const [col, v] of Object.entries(h5)) ws.getCell(`${col}5`).value = v;
      for (const [col, v] of Object.entries(h6)) ws.getCell(`${col}6`).value = v;
      ws.mergeCells('H5:K5');
      ws.mergeCells('L5:N5');
      for (const col of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W']) ws.mergeCells(`${col}5:${col}6`);
      for (const r of [5, 6]) {
        for (let k = 1; k <= 23; k++) {
          const c = ws.getRow(r).getCell(k);
          c.font = { bold: true };
          c.fill = HEAD;
          c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
          c.border = BORDER;
        }
      }
      ws.getRow(5).height = 30;

      let row = 7;
      let n = 1;
      const inDept = view.teachers.filter((t) => (t.teacher.department || '—') === dept).sort((x, y) => x.teacher.name.localeCompare(y.teacher.name));
      const nameCell = (t: (typeof inDept)[number]) => (t.teacher.rank ? `${t.teacher.name}(${t.teacher.rank})` : t.teacher.name);
      // Home teachers with all their courses, then teachers of other departments with only this department's courses.
      const blocks = [
        ...inDept.filter((x) => x.assigned.length).map((t) => ({ t, als: t.assigned, guest: false })),
        ...view.teachers
          .filter((t) => (t.teacher.department || '—') !== dept && t.assigned.some((x) => x.course?.department === dept))
          .sort((x, y) => x.teacher.name.localeCompare(y.teacher.name))
          .map((t) => ({ t, als: t.assigned.filter((x) => x.course?.department === dept), guest: true })),
      ];
      for (const { t, als, guest } of blocks) {
        const first = row;
        als.forEach((al, i) => {
          const c = al.course!;
          const part = al.part;
          const r = ws.getRow(row);
          const noBreakdown = c.lec_hours === null && c.lab_hours === null && c.tut_hours === null;
          const hours = [part === 'lab' ? 0 : noBreakdown ? c.crhr ?? 0 : c.lec_hours ?? 0, part === 'lecture' ? 0 : c.lab_hours ?? 0, part === 'lab' ? 0 : c.tut_hours ?? 0];
          const secs = [hours[0] ? c.lec_sections ?? 1 : 0, hours[1] ? c.lab_sections ?? 1 : 0, hours[2] ? c.tut_sections ?? 1 : 0];
          const secLabel = c.section ? ` (Section-${c.section.replace(/^sec\s*/i, '')})` : '';
          const cls = `${c.student_dept || c.department}${secLabel}`;
          const vals: (string | number | null)[] = [
            i === 0 ? n : null,
            i === 0 ? nameCell(t) : null,
            c.name + (part !== 'all' ? ` (${partLabel(part)})` : ''),
            cls,
            c.year_of_study,
            c.curriculum_semester || null,
            c.students,
            c.crhr,
            ...hours,
            ...secs,
          ];
          vals.forEach((v, k) => (r.getCell(k + 1).value = v));
          // Non-teaching loads on the teacher's first row: HDP, Position, Project advising, Batch advisor, QA committee.
          const firstLoads = [t.teacher.hdp, t.teacher.position_load, t.teacher.project_advisor, t.teacher.batch_advisor, t.teacher.qa_committee];
          if (i === 0 && !guest) firstLoads.forEach((v, k) => (r.getCell(15 + k).value = v || null));
          const rowLoads = i === 0 && !guest ? firstLoads.reduce((x, y) => x + (y || 0), 0) : 0;
          r.getCell(20).value = {
            formula: `(I${row}*L${row})+(J${row}*${lab}*M${row})+(K${row}*${tut}*N${row})+O${row}+P${row}+Q${row}+R${row}+S${row}`,
            result: Math.round((courseLoad(c, part, a).load + rowLoads) * 100) / 100,
          };
          for (let k = 1; k <= 23; k++) r.getCell(k).border = BORDER;
          row++;
        });
        const last = row - 1;
        // Research (no column in this layout) and other duties are added to the total, like "=SUM(T13:T15)+6".
        const added = guest ? 0 : Math.round(((t.teacher.other_load || 0) + (t.teacher.research || 0)) * 100) / 100;
        const sheetTotal = guest ? Math.round(als.reduce((x, y) => x + y.load, 0) * 100) / 100 : t.total;
        ws.getCell(`U${first}`).value = { formula: `SUM(T${first}:T${last})${added ? `+${added}` : ''}`, result: sheetTotal };
        if (vText(t.teacher.status)) ws.getCell(`V${first}`).value = t.teacher.status;
        // A teacher from another department: the offering sheets write "Requested" here (their load is on their own sheet).
        else if (guest) ws.getCell(`V${first}`).value = 'Requested';
        else ws.getCell(`V${first}`).value = { formula: `U${first}-${t.std}`, result: Math.round(t.overload * 100) / 100 };
        const remark = [t.teacher.notes, t.teacher.research ? `incl. research ${t.teacher.research} h` : ''].filter(Boolean).join(' · ');
        if (remark) ws.getCell(`W${first}`).value = remark;
        if (last > first) for (const col of ['A', 'B', 'U', 'V', 'W']) ws.mergeCells(`${col}${first}:${col}${last}`);
        for (const col of ['A', 'B', 'U', 'V', 'W']) ws.getCell(`${col}${first}`).alignment = { vertical: 'middle', wrapText: col === 'W' };
        if (t.overload > 0 && !vText(t.teacher.status) && !guest) ws.getCell(`V${first}`).font = { bold: true, color: { argb: 'FFC0262D' } };
        n++;
      }
      // Staff of the department with no course this semester (leave, other duties …), as in the offering sheet.
      for (const t of inDept.filter((x) => !x.assigned.length && (x.teacher.active || onLeave(x.teacher.status)))) {
        const r = ws.getRow(row);
        r.getCell(1).value = n++;
        r.getCell(2).value = nameCell(t);
        if (t.teacher.status && t.teacher.status !== 'Active') r.getCell(22).value = t.teacher.status;
        if (t.teacher.notes) r.getCell(23).value = t.teacher.notes;
        for (let k = 1; k <= 23; k++) r.getCell(k).border = BORDER;
        row++;
      }
      for (const col of ['T', 'U', 'V']) ws.getColumn(col).numFmt = '0.00';
      ws.views = [{ state: 'frozen', ySplit: 6 }];
    }

    // Load summary per teacher
    const ls = wb.addWorksheet('Load Summary');
    const lh = ['Teacher', 'Dept', 'Degree', 'Experience (yr)', 'Status', 'Courses given', 'Course load', 'Lab hours', 'Other load', 'Total load', 'Over load', 'Standard load', 'Limit', '1st choice', '2nd choice', '3rd choice', 'Other choices', 'Taught before'];
    ls.addRow(lh);
    for (const t of view.teachers.filter((x) => x.teacher.active)) {
      const ch = (p: number) => t.choices.filter((c) => c.priority === p).map((c) => c.course?.name).join(', ');
      ls.addRow([
        t.teacher.name,
        t.teacher.department,
        t.teacher.degree,
        t.teacher.experience,
        t.teacher.status,
        t.assigned.map((x) => `${x.course?.name}${x.part !== 'all' ? ` (${partLabel(x.part)})` : ''}`).join('; '),
        t.courseLoad,
        t.labHours,
        t.extra,
        t.total,
        Math.round(t.overload * 100) / 100,
        t.std,
        t.cap,
        ch(1),
        ch(2),
        ch(3),
        t.choices.filter((c) => c.priority > 3).map((c) => `${ordinal(c.priority)}: ${c.course?.name}`).join('; '),
        t.teacher.past_courses.split('\n').filter(Boolean).join('; '),
      ]);
    }
    styleTable(ls, [24, 7, 8, 10, 11, 48, 10, 9, 9, 9, 11, 7, 30, 30, 30, 30, 40]);

    // Choices per course
    const cs = wb.addWorksheet('Course Choices');
    cs.addRow(['Dept', 'Class', 'Year', 'Curriculum sem.', 'Course', 'Code', 'Load', '1st choice by', '2nd choice by', '3rd choice by', 'Later choice by', 'Allocated to', 'Clash (several 1st choices)']);
    for (const c of view.courses) {
      const by = (p: (n: number) => boolean) => c.candidates.filter((x) => p(x.priority)).map((x) => x.teacher.name).join(', ');
      cs.addRow([
        c.course.department,
        classLabel(c.course),
        c.course.year_of_study,
        c.course.curriculum_semester,
        c.course.name,
        c.course.code,
        c.load,
        by((p) => p === 1),
        by((p) => p === 2),
        by((p) => p === 3),
        by((p) => p > 3),
        c.assigned.map((x) => `${x.teacher?.name}${x.part !== 'all' ? ` (${partLabel(x.part)})` : ''}`).join(', '),
        c.firstChoiceCount > 1 ? `Yes (${c.firstChoiceCount})` : '',
      ]);
    }
    styleTable(cs, [7, 10, 6, 10, 40, 11, 7, 26, 26, 26, 26, 30, 12]);

    // Not allocated
    const us = wb.addWorksheet('Not Allocated');
    us.addRow(['Dept', 'Class', 'Year', 'Course', 'Code', 'Load', 'Chosen by', 'Why']);
    for (const c of view.unassigned) {
      us.addRow([
        c.course.department,
        classLabel(c.course),
        c.course.year_of_study,
        c.course.name,
        c.course.code,
        c.load,
        c.candidates.map((x) => `${x.teacher.name} (${ordinal(x.priority)})`).join(', '),
        c.candidates.length ? 'Not assigned yet' : 'Nobody chose it',
      ]);
    }
    styleTable(us, [7, 10, 6, 40, 11, 7, 40, 20]);

    const buf = await wb.xlsx.writeBuffer();
    const fname = `Course_Allocation_${a.academicYear}_${a.semester}.xlsx`.replace(/[^\w.\-]+/g, '_');
    return new Response(buf as ArrayBuffer, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${fname}"`,
        'cache-control': 'no-store',
      },
    });
  } catch (e) {
    return fail(e);
  }
}

function styleTable(ws: ExcelJS.Worksheet, widths: number[]) {
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const h = ws.getRow(1);
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
    c.alignment = { wrapText: true, vertical: 'middle' };
  });
  h.height = 30;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: widths.length } };
}
