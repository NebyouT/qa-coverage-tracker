import ExcelJS from 'exceljs';
import { fail, requireAdmin } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Blank Excel templates to fill and import: ?kind=teachers or ?kind=courses */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const kind = new URL(req.url).searchParams.get('kind') === 'courses' ? 'courses' : 'teachers';
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(kind === 'courses' ? 'Courses' : 'Teachers');
    const cols =
      kind === 'courses'
        ? [
            ['Department', 'SE', 12],
            ['Course Title', 'Object Oriented Programming', 36],
            ['Course Code', 'SEng2031', 12],
            ['Students Dept', 'SE', 12],
            ['Section', '', 9],
            ['Class Year', 3, 9],
            ['Curriculum Semester', 'I', 11],
            ['Batch', '', 9],
            ['Cr Hr', 3, 7],
            ['Lec hr', 2, 7],
            ['Lab hr', 3, 7],
            ['Tut hr', 0, 7],
            ['Lec sections', 1, 9],
            ['Lab sections', 2, 9],
            ['Tut sections', 0, 9],
            ['Students', 45, 9],
          ]
        : [
            ['Name', 'Abebe K.', 24],
            ['Department', 'SE', 12],
            ['Degree', 'MSc', 9],
            ['Specialization', 'Software Engineering', 26],
            ['Years of Experience', 6, 11],
            ['Status', 'Active', 12],
            ['Courses taught before', 'Object Oriented Programming; Advanced Database System', 50],
            ['Research', 0, 9],
            ['Position', 0, 9],
            ['HDP', 0, 7],
            ['Batch Advisor', 0, 9],
            ['Project Advisor', 0, 9],
            ['QA Committee', 0, 9],
            ['Max Load', '', 9],
            ['Notes', '', 30],
          ];
    cols.forEach(([h, , w], i) => {
      const cell = ws.getRow(1).getCell(i + 1);
      cell.value = h as string;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
      cell.alignment = { wrapText: true, vertical: 'middle' };
      ws.getColumn(i + 1).width = w as number;
    });
    ws.getRow(1).height = 32;
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const example = cols.map(([h, ex]) => `${h}: ${ex === '' ? '(empty)' : ex}`).join('  |  ');
    const note = wb.addWorksheet('How to fill');
    const lines =
      kind === 'courses'
        ? [
            'One row per course offering (per class/section), starting on row 2 of the Courses sheet.',
            'Students Dept: the class taking the course (e.g. IE when SE teaches IE students). Section: e.g. Sec 1.',
            'Hours are per week. Sections: how many groups are taught. Load = Lec hr × Lec sections + 0.67 × (Lab hr × Lab sections + Tut hr × Tut sections).',
            'The course offering sheet of the department can also be imported directly.',
          ]
        : [
            'One row per teacher, starting on row 2 of the Teachers sheet.',
            'Degree: BSc, MSc or PhD. Status: Active, Part-time, Contract or Study leave (study leave is skipped by automatic allocation).',
            'Courses taught before: separate with ; — or import a past course offering instead.',
            'Research, Position, HDP, Batch/Project Advisor and QA Committee are the non-teaching loads (hours) from the offering sheet.',
            'Max Load: leave empty to use the standard load + allowed overload from Settings.',
          ];
    lines.push('', `Example row → ${example}`);
    lines.forEach((l, i) => (note.getRow(i + 1).getCell(1).value = l));
    note.getColumn(1).width = 120;
    const buf = await wb.xlsx.writeBuffer();
    return new Response(buf as ArrayBuffer, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${kind === 'courses' ? 'Course_List_Template' : 'Teacher_List_Template'}.xlsx"`,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
