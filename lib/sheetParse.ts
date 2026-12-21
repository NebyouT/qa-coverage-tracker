import 'server-only';
import type ExcelJS from 'exceljs';
import { clean, int, normSemester, num, splitClass } from './normalize';

/** A cell's plain value (formula results, rich text and hyperlinks unwrapped). */
export function cellValue(cell: ExcelJS.Cell): unknown {
  const v = cell.value as any;
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    if (v instanceof Date) return v;
    if ('result' in v) return v.result ?? null;
    if ('richText' in v) return v.richText.map((t: any) => t.text).join('');
    if ('text' in v) return v.text;
    return null;
  }
  return v;
}

const text = (ws: ExcelJS.Worksheet, r: number, c: number) => (c ? clean(cellValue(ws.getRow(r).getCell(c))) : '');
const number = (ws: ExcelJS.Worksheet, r: number, c: number) => (c ? num(cellValue(ws.getRow(r).getCell(c))) : null);

/** Finds the header row: the first row (of the first 20) where at least `need` of the patterns match a cell. */
function headerRow(ws: ExcelJS.Worksheet, patterns: RegExp[], need: number) {
  for (let r = 1; r <= Math.min(20, ws.rowCount); r++) {
    const cells: string[] = [];
    for (let c = 1; c <= Math.min(40, ws.columnCount || 40); c++) cells.push(text(ws, r, c));
    if (patterns.filter((p) => cells.some((x) => p.test(x))).length >= need) return r;
  }
  return 0;
}

function columns(ws: ExcelJS.Worksheet, row: number, map: Record<string, RegExp>) {
  const out: Record<string, number> = {};
  for (let c = 1; c <= Math.min(40, ws.columnCount || 40); c++) {
    const h = text(ws, row, c);
    if (!h) continue;
    for (const [key, re] of Object.entries(map)) if (!out[key] && re.test(h)) out[key] = c;
  }
  return out;
}

export type OfferingRow = {
  row: number;
  instructor: string;
  title: string;
  code: string;
  batch: string;
  /** offering department of this row (course template only; the offering gives it in the title) */
  dept: string;
  studentDept: string;
  section: string;
  students: number | null;
  year: number | null;
  sem: string;
  crhr: number | null;
  hours: [number | null, number | null, number | null];
  sections: [number | null, number | null, number | null];
  /** non-teaching loads given on the instructor's first row */
  loads: { research: number | null; position: number | null; hdp: number | null; batch: number | null; project: number | null; qa: number | null };
};

export type ParsedSheet = {
  format: 'offering' | 'courses';
  academicYear: string;
  semester: string;
  department: string;
  rows: OfferingRow[];
  problems: string[];
};

/** Is this sheet a course offering (Ins. Name … Course Title …) or a plain course list? */
export function detectCourseSheet(ws: ExcelJS.Worksheet): 'offering' | 'courses' | null {
  if (headerRow(ws, [/^ins\.?\s*name|^instructor/i, /course\s*title|course\s*name/i], 2)) return 'offering';
  if (headerRow(ws, [/course\s*title|course\s*name|^course$/i, /class\s*year|year\s*of\s*study|^year$/i], 2)) return 'courses';
  return null;
}

/**
 * Reads the department course offering layout (one or two header rows; "Hours for" and "No. of Sections" each span
 * Lec/Lab/Tut columns) or the simple course template. The instructor cell may be merged over several rows.
 */
export function parseCourseSheet(ws: ExcelJS.Worksheet, departments: { code: string; name: string }[]): ParsedSheet {
  const kind = detectCourseSheet(ws);
  if (!kind) return { format: 'courses', academicYear: '', semester: '', department: '', rows: [], problems: ['No "Course Title" and "Class Year" columns found.'] };
  const h =
    kind === 'offering'
      ? headerRow(ws, [/^ins\.?\s*name|^instructor/i, /course\s*title|course\s*name/i], 2)
      : headerRow(ws, [/course\s*title|course\s*name|^course$/i, /class\s*year|year\s*of\s*study|^year$/i], 2);
  const c = columns(ws, h, {
    instructor: /^ins\.?\s*name|^instructor|^teacher/i,
    title: /course\s*title|course\s*name|^course$/i,
    code: /course\s*code|^code$/i,
    studentDept: /student.*dep|dep.*student|^class$/i,
    section: /^section$|^sec\.?$/i,
    students: /#|of\s*students|no\.?\s*of\s*stud|^students$/i,
    year: /class\s*year|year\s*of\s*study|^year$/i,
    sem: /^sem|curriculum\s*sem/i,
    crhr: /cr\.?\s*hr|credit/i,
    hoursFor: /hours\s*for|contact\s*hour/i,
    lecHr: /^lec(ture)?\.?\s*(hr|hours?)/i,
    labHr: /^lab\.?\s*(hr|hours?)/i,
    tutHr: /^tut(orial)?\.?\s*(hr|hours?)/i,
    sections: /no\.?\s*of\s*sections|^sections$/i,
    lecSec: /^lec(ture)?\.?\s*sec/i,
    labSec: /^lab\.?\s*sec/i,
    tutSec: /^tut(orial)?\.?\s*sec/i,
    research: /^research/i,
    position: /^position/i,
    hdp: /^hdp/i,
    batch: /bach|batch\s*a/i,
    project: /project/i,
    qa: /qa\.?\s*comm/i,
    dept: /^dep(artment|t)?\.?$/i,
    courseBatch: /^batch$/i,
  });
  // The offering puts Lec/Lab/Tut under "Hours for" and "No. of Sections" in the next header row.
  const lecHr = c.lecHr || c.hoursFor;
  const labHr = c.labHr || (c.hoursFor ? c.hoursFor + 1 : 0);
  const tutHr = c.tutHr || (c.hoursFor ? c.hoursFor + 2 : 0);
  const lecSec = c.lecSec || c.sections;
  const labSec = c.labSec || (c.sections ? c.sections + 1 : 0);
  const tutSec = c.tutSec || (c.sections ? c.sections + 2 : 0);

  let academicYear = '';
  let semester = '';
  let department = '';
  for (let r = 1; r < h; r++) {
    for (let col = 1; col <= 6; col++) {
      const t = text(ws, r, col);
      if (!t) continue;
      if (/offering|allocation/i.test(t)) {
        const y = t.match(/(\d{4})/);
        if (y) academicYear = `${y[1]} E.C.`;
        const sm = t.match(/semester\s*([IVX12l]+)/i);
        if (sm) semester = normSemester(sm[1]);
      }
      if (/depart\s*ment|department/i.test(t)) {
        const name = t.replace(/.*depart\s*ment\s*(of)?/i, '').replace(/\s+/g, '').toLowerCase();
        const d = departments.find((x) => x.name.replace(/\s+/g, '').toLowerCase() === name || x.code.toLowerCase() === name);
        if (d) department = d.code;
      }
    }
  }

  const rows: OfferingRow[] = [];
  const problems: string[] = [];
  let instructor = '';
  const start = kind === 'offering' && /lec|lab|tut/i.test(text(ws, h + 1, lecHr) + text(ws, h + 1, labHr)) ? h + 2 : h + 1;
  for (let r = start; r <= ws.rowCount; r++) {
    const inst = text(ws, r, c.instructor);
    const title = text(ws, r, c.title);
    if (/batch\s*advis|assigned\s*instructor/i.test(`${inst} ${title}`)) break;
    if (c.instructor && inst) instructor = inst;
    if (!title) continue;
    const year = int(number(ws, r, c.year), 1, 7);
    if (!year) {
      problems.push(`Row ${r}: "${title}" has no class year`);
      continue;
    }
    const cls = splitClass(text(ws, r, c.studentDept));
    rows.push({
      row: r,
      instructor: c.instructor ? instructor : '',
      title,
      code: text(ws, r, c.code),
      batch: text(ws, r, c.courseBatch),
      dept: text(ws, r, c.dept).toUpperCase(),
      studentDept: cls.dept,
      section: text(ws, r, c.section) || cls.section,
      students: int(number(ws, r, c.students), 0, 100000),
      year,
      sem: text(ws, r, c.sem),
      crhr: number(ws, r, c.crhr),
      hours: [number(ws, r, lecHr), number(ws, r, labHr), number(ws, r, tutHr)],
      sections: [int(number(ws, r, lecSec), 0, 50), int(number(ws, r, labSec), 0, 50), int(number(ws, r, tutSec), 0, 50)],
      loads: {
        research: number(ws, r, c.research),
        position: number(ws, r, c.position),
        hdp: number(ws, r, c.hdp),
        batch: number(ws, r, c.batch),
        project: number(ws, r, c.project),
        qa: number(ws, r, c.qa),
      },
    });
    if (!department && c.dept) department = text(ws, r, c.dept).toUpperCase();
  }
  return { format: kind, academicYear, semester, department, rows, problems };
}

export type TeacherRow = {
  row: number;
  name: string;
  department: string;
  degree: string;
  experience: number | null;
  specialization: string;
  status: string;
  pastCourses: string[];
  loads: { research: number | null; position: number | null; hdp: number | null; batch: number | null; project: number | null; qa: number | null };
  maxLoad: number | null;
  notes: string;
};

/** Reads a teacher list: Name, Department, Degree, Specialization, Years of experience, Status, loads, courses taught before. */
export function parseTeacherSheet(ws: ExcelJS.Worksheet): { rows: TeacherRow[]; problems: string[] } {
  const h = headerRow(ws, [/name|instructor|teacher/i, /dep|degree|qualification|experience|speciali/i], 2);
  if (!h) return { rows: [], problems: ['No "Name" column found.'] };
  const c = columns(ws, h, {
    name: /full\s*name|^name|instructor|teacher/i,
    department: /^dep/i,
    degree: /degree|qualification|level/i,
    specialization: /speciali|field|background|major|education/i,
    experience: /experience|years/i,
    status: /status/i,
    past: /past|taught|previous|history/i,
    research: /^research/i,
    position: /^position/i,
    hdp: /^hdp/i,
    batch: /bach|batch/i,
    project: /project/i,
    qa: /qa/i,
    maxLoad: /max/i,
    notes: /note|remark/i,
  });
  const rows: TeacherRow[] = [];
  for (let r = h + 1; r <= ws.rowCount; r++) {
    const name = text(ws, r, c.name);
    if (!name) continue;
    rows.push({
      row: r,
      name,
      department: text(ws, r, c.department).toUpperCase(),
      degree: normDegree(text(ws, r, c.degree)),
      experience: int(number(ws, r, c.experience), 0, 60),
      specialization: text(ws, r, c.specialization),
      status: text(ws, r, c.status),
      pastCourses: text(ws, r, c.past)
        .split(/;|\n|,(?![^(]*\))/)
        .map((x) => x.trim())
        .filter(Boolean),
      loads: {
        research: number(ws, r, c.research),
        position: number(ws, r, c.position),
        hdp: number(ws, r, c.hdp),
        batch: number(ws, r, c.batch),
        project: number(ws, r, c.project),
        qa: number(ws, r, c.qa),
      },
      maxLoad: number(ws, r, c.maxLoad),
      notes: text(ws, r, c.notes),
    });
  }
  return { rows, problems: [] };
}

export function normDegree(v: string) {
  const t = v.toLowerCase().replace(/[^a-z]/g, '');
  if (!t) return '';
  if (t.startsWith('phd') || t.startsWith('doctor')) return 'PhD';
  if (t.startsWith('ms') || t.startsWith('master') || t === 'ma' || t === 'mba') return 'MSc';
  if (t.startsWith('bs') || t.startsWith('bach') || t === 'ba') return 'BSc';
  return v;
}
