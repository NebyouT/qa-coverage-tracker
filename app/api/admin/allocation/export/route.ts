import ExcelJS from 'exceljs';
import { fail, requireAdmin } from '@/lib/http';
import { getSettings, listCourses } from '@/lib/repo';
import { listAllocations, listChoices, listProfiles } from '@/lib/allocRepo';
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
    const [teachers, choices, allocations] = await Promise.all([listProfiles(), listChoices(a), listAllocations(courses.map((c) => c.id))]);
    const view = buildView({ settings: a, courses, teachers, choices, allocations });
    const lab = a.labFactor;
    const tut = a.tutFactor;
    const semRoman = /II$/.test(a.semester) ? 'II' : 'I';

    const wb = new ExcelJS.Workbook();
    wb.creator = 'QA Coverage Tracker';
    const deptName = (code: string) => settings.departments.find((d) => d.code === code)?.name ?? code;
    const depts = [...new Set(view.teachers.filter((t) => t.assigned.length).map((t) => t.teacher.department || '—'))].sort();

    for (const dept of depts) {
      const ws = wb.addWorksheet(`${dept} Allocation`.slice(0, 31));
      const widths = [5, 16, 40, 11, 9, 7, 6, 6, 6, 6, 6, 6, 6, 6, 9, 9, 6, 7, 8, 10, 8, 9, 9];
      widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
      ws.mergeCells('A1:W1');
      ws.getCell('A1').value = settings.schoolName.toUpperCase();
      ws.getCell('A2').value = settings.schoolName;
      ws.getCell('A3').value = `Department of ${deptName(dept)}`;
      ws.getCell('A4').value = `Course allocation for ${a.academicYear} Semester ${semRoman}`;
      [1, 2, 3, 4].forEach((r) => (ws.getRow(r).font = { bold: true, size: r === 1 ? 13 : 11 }));

      const h5 = ['No.', 'Ins. Name', 'Course Title', 'Students Dep.t', '# of Students', 'Class Year', 'Sem.r', 'Cr. Hr.', 'Hours for', '', '', 'No. of Sections', '', '', 'Research  ', 'Position ', 'HDP', 'Bach A. ', 'Project A.', 'QA. Committee', 'Sum', 'Total Load', 'Over Load'];
      const h6 = ['', '', '', '', '', '', '', '', 'Lec. hr', 'Lab.hr', 'Tut.hr', 'Lec. hr', 'Lab. hr', 'Tut. hr', '', '', '', '', '', '', '', '', ''];
      h5.forEach((v, i) => (ws.getRow(5).getCell(i + 1).value = v));
      h6.forEach((v, i) => (ws.getRow(6).getCell(i + 1).value = v || null));
      ws.mergeCells('I5:K5');
      ws.mergeCells('L5:N5');
      for (const col of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W']) ws.mergeCells(`${col}5:${col}6`);
      for (const r of [5, 6]) {
        ws.getRow(r).eachCell({ includeEmpty: true }, (c) => {
          c.font = { bold: true };
          c.fill = HEAD;
          c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
          c.border = BORDER;
        });
      }

      let row = 7;
      let n = 1;
      const list = view.teachers.filter((t) => (t.teacher.department || '—') === dept && t.assigned.length).sort((x, y) => x.teacher.name.localeCompare(y.teacher.name));
      for (const t of list) {
        const first = row;
        t.assigned.forEach((al, i) => {
          const c = al.course!;
          const part = al.part;
          const r = ws.getRow(row);
          const hours = [part === 'lab' ? 0 : c.lec_hours ?? (c.lab_hours === null && c.tut_hours === null ? c.crhr : 0) ?? 0, part === 'lecture' ? 0 : c.lab_hours ?? 0, part === 'lab' ? 0 : c.tut_hours ?? 0];
          const secs = [
            hours[0] ? c.lec_sections ?? 1 : 0,
            hours[1] ? c.lab_sections ?? 1 : 0,
            hours[2] ? c.tut_sections ?? 1 : 0,
          ];
          const vals: (string | number | null)[] = [
            i === 0 ? n : null,
            i === 0 ? t.teacher.name : null,
            c.name + (part !== 'all' ? ` (${partLabel(part)})` : ''),
            c.student_dept ? `${c.student_dept}${c.section ? ` [${c.section}]` : ''}` : c.section ? `${c.department} [${c.section}]` : c.department,
            c.students,
            c.year_of_study,
            c.curriculum_semester || null,
            c.crhr,
            ...hours,
            ...secs,
          ];
          vals.forEach((v, k) => (r.getCell(k + 1).value = v));
          if (i === 0) {
            const loads = [t.teacher.research, t.teacher.position_load, t.teacher.hdp, t.teacher.batch_advisor, t.teacher.project_advisor, t.teacher.qa_committee];
            loads.forEach((v, k) => (r.getCell(15 + k).value = v || null));
          }
          const res = courseLoad(c, part, a).load + (i === 0 ? t.extra : 0);
          r.getCell(21).value = {
            formula: `I${row}*L${row}+${lab}*J${row}*M${row}+${tut}*K${row}*N${row}+SUM(O${row}:T${row})`,
            result: Math.round(res * 100) / 100,
          };
          for (let k = 1; k <= 23; k++) r.getCell(k).border = BORDER;
          row++;
        });
        const last = row - 1;
        ws.getCell(`V${first}`).value = { formula: `SUM(U${first}:U${last})`, result: t.total };
        ws.getCell(`W${first}`).value = { formula: `V${first}-${a.standardLoad}`, result: Math.round((t.total - a.standardLoad) * 100) / 100 };
        if (last > first) for (const col of ['A', 'B', 'V', 'W']) ws.mergeCells(`${col}${first}:${col}${last}`);
        for (const col of ['A', 'B', 'V', 'W']) ws.getCell(`${col}${first}`).alignment = { vertical: 'middle' };
        if (t.total > a.standardLoad) ws.getCell(`W${first}`).font = { bold: true, color: { argb: 'FFC0262D' } };
        n++;
      }
      for (const col of ['U', 'V', 'W']) ws.getColumn(col).numFmt = '0.00';
      ws.views = [{ state: 'frozen', ySplit: 6 }];
    }

    // Load summary per teacher
    const ls = wb.addWorksheet('Load Summary');
    const lh = ['Teacher', 'Dept', 'Degree', 'Experience (yr)', 'Status', 'Courses given', 'Course load', 'Lab hours', 'Other load', 'Total load', `Over load (−${a.standardLoad})`, 'Limit', '1st choice', '2nd choice', '3rd choice', 'Other choices', 'Taught before'];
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
