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
    if ('formula' in v || 'sharedFormula' in v) return null;
    if ('richText' in v) return v.richText.map((t: any) => t.text).join('');
    if ('text' in v) return v.text;
    return null;
  }
  return v;
}

const text = (ws: ExcelJS.Worksheet, r: number, c: number) => (c ? clean(cellValue(ws.getRow(r).getCell(c))) : '');
const number = (ws: ExcelJS.Worksheet, r: number, c: number) => (c ? num(cellValue(ws.getRow(r).getCell(c))) : null);
const maxCol = (ws: ExcelJS.Worksheet) => Math.min(40, ws.columnCount || 40);

/** Finds the header row: the first row (of the first 20) where every pattern matches some cell. */
function headerRow(ws: ExcelJS.Worksheet, patterns: RegExp[]) {
  for (let r = 1; r <= Math.min(20, ws.rowCount); r++) {
    const cells: string[] = [];
    for (let c = 1; c <= maxCol(ws); c++) cells.push(text(ws, r, c));
    if (patterns.every((p) => cells.some((x) => p.test(x)))) return r;
  }
  return 0;
}

function columns(ws: ExcelJS.Worksheet, row: number, map: Record<string, RegExp>) {
  const out: Record<string, number> = {};
  for (let c = 1; c <= maxCol(ws); c++) {
    const h = text(ws, row, c);
    if (!h) continue;
    for (const [key, re] of Object.entries(map)) if (!out[key] && re.test(h)) out[key] = c;
  }
  return out;
}

/** "Girum Dagnaw(Assist. Professor)" -> { name: "Girum Dagnaw", rank: "Assist. Professor" } */
export function splitNameRank(v: string): { name: string; rank: string } {
  const m = clean(v).match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return m ? { name: m[1].trim(), rank: m[2].trim() } : { name: clean(v), rank: '' };
}

const INSTRUCTOR = /^ins\.?\s*name|^instructor|^name$|^teacher/i;
const TITLE = /course\s*title|course\s*name|^course$/i;
const YEAR = /class\s*year|year\s*of\s*study|^year$/i;

type Loads = { research: number | null; position: number | null; hdp: number | null; batch: number | null; project: number | null; qa: number | null };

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
  /** non-teaching loads written on this row */
  loads: Loads;
  /** the row's "Sum" value as written in the file */
  sum: number | null;
};

/** One instructor block of a course offering (also instructors listed without courses, e.g. on leave). */
export type Staff = {
  name: string;
  rank: string;
  rows: OfferingRow[];
  /** G. Total / Total Load */
  total: number | null;
  /** O. Load / Over Load as a number (null when the cell holds text) */
  overload: number | null;
  /** total − overload: the standard load used for this teacher (9 or 12 in the IT file) */
  stdLoad: number | null;
  /** hours added to the total beyond the course rows (e.g. "+6" for other duties) */
  extra: number;
  /** text in the over-load column, e.g. "Study Leave", "Requested" */
  statusText: string;
  remark: string;
};

export type ParsedSheet = {
  format: 'offering' | 'courses';
  academicYear: string;
  semester: string;
  department: string;
  rows: OfferingRow[];
  staff: Staff[];
  problems: string[];
};

/** Is this sheet a course offering (instructor blocks with "Hours for") or a plain course list? */
export function detectCourseSheet(ws: ExcelJS.Worksheet): 'offering' | 'courses' | null {
  if (headerRow(ws, [INSTRUCTOR, /hours\s*for/i, YEAR]) || headerRow(ws, [INSTRUCTOR, TITLE, YEAR])) return 'offering';
  if (headerRow(ws, [TITLE, YEAR])) return 'courses';
  return null;
}

/**
 * Reads a department course offering (SE layout: "Ins. Name | Course Title | Students Dep.t | # of Students | Class Year |
 * Sem.r | Cr. Hr. | Hours for Lec/Lab/Tut | No. of Sections | Research … | Sum | Total Load | Over Load";
 * IT layout: "# | Name | (title, no header) | Dep't | Class Year | Semr | # Size | Hours for CrHr/Lec/Lab/Tut | No. of
 * Sections | HDP | Position | Project | Batch Advisor | QA Committee | Sum | G. Total | O. Load | Remark")
 * or the simple course template. Instructor cells may be merged over several rows.
 */
export function parseCourseSheet(ws: ExcelJS.Worksheet, departments: { code: string; name: string }[]): ParsedSheet {
  const kind = detectCourseSheet(ws);
  const empty = { academicYear: '', semester: '', department: '', rows: [], staff: [] };
  if (!kind) return { format: 'courses', ...empty, problems: ['No "Course Title" and "Class Year" columns found.'] };
  const h = kind === 'offering' ? headerRow(ws, [INSTRUCTOR, /hours\s*for/i, YEAR]) || headerRow(ws, [INSTRUCTOR, TITLE, YEAR]) : headerRow(ws, [TITLE, YEAR]);

  const c = columns(ws, h, {
    instructor: INSTRUCTOR,
    title: TITLE,
    code: /course\s*code|^code$/i,
    studentDept: kind === 'offering' ? /student.*dep|dep.*student|^class$|^dep'?\.?t\.?$|^dep\.?$/i : /student.*dep|dep.*student|^class$/i,
    section: /^section$|^sec\.?$/i,
    students: /#\s*(of\s*)?(students|size)|of\s*students|^size$|^students$/i,
    year: YEAR,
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
    qa: /qa\.?\s*comm|quality\s*assurance/i,
    sum: /^sum$/i,
    total: /g\.?\s*total|total\s*load|^total$/i,
    overload: /o\.?\s*load|over\s*load/i,
    remark: /remark/i,
    dept: /^dep(artment)?\.?$/i,
    courseBatch: /^batch$/i,
  });
  if (kind === 'offering' && !c.title && c.instructor) c.title = c.instructor + 1; // the IT layout leaves the title header empty

  // Two-row headers: "Hours for" and "No. of Sections" have Cr/Lec/Lab/Tut sub-headers in the next row.
  const sub = h + 1;
  const subText = (col: number) => text(ws, sub, col).toLowerCase();
  let hasSubRow = false;
  if (c.hoursFor) {
    const end = c.sections || c.hoursFor + 4;
    for (let col = c.hoursFor; col < end; col++) {
      const t = subText(col);
      if (!t) continue;
      hasSubRow = true;
      if (/cr/.test(t)) c.crhr = c.crhr || col;
      else if (/lec/.test(t)) c.lecHr = col;
      else if (/lab/.test(t)) c.labHr = col;
      else if (/tut/.test(t)) c.tutHr = col;
    }
    if (!hasSubRow) {
      c.lecHr ||= c.hoursFor;
      c.labHr ||= c.hoursFor + 1;
      c.tutHr ||= c.hoursFor + 2;
    }
  }
  if (c.sections) {
    let found = false;
    for (let col = c.sections; col < c.sections + 3; col++) {
      const t = subText(col);
      if (!t) continue;
      found = true;
      if (/lec/.test(t)) c.lecSec = col;
      else if (/lab/.test(t)) c.labSec = col;
      else if (/tut/.test(t)) c.tutSec = col;
    }
    hasSubRow ||= found;
    if (!found) {
      c.lecSec ||= c.sections;
      c.labSec ||= c.sections + 1;
      c.tutSec ||= c.sections + 2;
    }
  }

  // Year, semester and department from the title rows.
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
        const sm = t.match(/semester\s*([IVX12l]+)\b/i);
        if (sm) semester = normSemester(sm[1]);
        else if (/(first|1st)\s+semester/i.test(t)) semester = 'Semester I';
        else if (/(second|2nd)\s+semester/i.test(t)) semester = 'Semester II';
      }
      if (/depart\s*ment|department/i.test(t)) {
        const name = t.replace(/.*depart\s*ment\s*(of)?/i, '').replace(/\s+/g, '').toLowerCase();
        const d = departments.find((x) => x.name.replace(/\s+/g, '').toLowerCase() === name || x.code.toLowerCase() === name);
        if (d) department = d.code;
      }
    }
  }

  const rows: OfferingRow[] = [];
  const staff: Staff[] = [];
  const problems: string[] = [];
  let current: Staff | null = null;
  const loads = (r: number): Loads => ({
    research: number(ws, r, c.research),
    position: number(ws, r, c.position),
    hdp: number(ws, r, c.hdp),
    batch: number(ws, r, c.batch),
    project: number(ws, r, c.project),
    qa: number(ws, r, c.qa),
  });

  for (let r = hasSubRow ? h + 2 : h + 1; r <= ws.rowCount; r++) {
    const instRaw = text(ws, r, c.instructor);
    const title = text(ws, r, c.title);
    if (/batch\s*advis|assigned\s*instructor/i.test(`${instRaw} ${title}`)) break;
    // A new instructor block starts where the (merged) name cell has its value.
    const isMaster = c.instructor ? isBlockStart(ws, r, c.instructor) : false;
    if (c.instructor && instRaw && isMaster && !/^(tba|tbd|name)$/i.test(instRaw)) {
      const { name, rank } = splitNameRank(instRaw);
      const overloadRaw = cellValue(ws.getRow(r).getCell(c.overload || 0));
      const total = number(ws, r, c.total);
      const overload = typeof overloadRaw === 'number' ? overloadRaw : null;
      current = {
        name,
        rank,
        rows: [],
        total,
        overload,
        stdLoad: total !== null && overload !== null ? Math.round((total - overload) * 100) / 100 : null,
        extra: 0,
        statusText: typeof overloadRaw === 'string' ? clean(overloadRaw) : '',
        remark: text(ws, r, c.remark),
      };
      staff.push(current);
    } else if (c.instructor && !instRaw && !title && !isMaster) {
      // blank row inside or after a block
    }
    if (!title) continue;
    const year = int(number(ws, r, c.year), 1, 7);
    if (!year) {
      problems.push(`Row ${r}: "${title}" has no class year`);
      continue;
    }
    const cls = splitClass(text(ws, r, c.studentDept));
    const row: OfferingRow = {
      row: r,
      instructor: current?.name ?? '',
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
      hours: [number(ws, r, c.lecHr), number(ws, r, c.labHr), number(ws, r, c.tutHr)],
      sections: [int(number(ws, r, c.lecSec), 0, 50), int(number(ws, r, c.labSec), 0, 50), int(number(ws, r, c.tutSec), 0, 50)],
      loads: loads(r),
      sum: number(ws, r, c.sum),
    };
    rows.push(row);
    current?.rows.push(row);
    if (!department && c.dept) department = row.dept;
  }
  // Extra hours added to a teacher's total beyond their course rows (the "+6" in "=SUM(T13:T15)+6").
  for (const s of staff) {
    const sumRows = s.rows.reduce((n, r) => n + (r.sum ?? 0), 0);
    if (s.total !== null && s.rows.length && s.rows.every((r) => r.sum !== null)) {
      const extra = Math.round((s.total - sumRows) * 100) / 100;
      s.extra = Math.abs(extra) >= 0.01 ? extra : 0;
    }
  }
  return { format: kind, academicYear, semester, department, rows, staff, problems };
}

/** True when this cell starts a value: it is not the lower part of a vertical merge. */
function isBlockStart(ws: ExcelJS.Worksheet, r: number, col: number) {
  const cell = ws.getRow(r).getCell(col);
  const master = (cell as any).master as ExcelJS.Cell | undefined;
  return !master || master.address === cell.address;
}

export type TeacherRow = {
  row: number;
  name: string;
  rank: string;
  department: string;
  degree: string;
  experience: number | null;
  specialization: string;
  status: string;
  pastCourses: string[];
  loads: Loads;
  maxLoad: number | null;
  stdLoad: number | null;
  notes: string;
};

/** Reads a teacher list: Name, Department, Degree, Specialization, Years of experience, Status, loads, courses taught before. */
export function parseTeacherSheet(ws: ExcelJS.Worksheet): { rows: TeacherRow[]; problems: string[] } {
  let h = 0;
  for (let r = 1; r <= Math.min(20, ws.rowCount) && !h; r++) {
    const cells: string[] = [];
    for (let col = 1; col <= maxCol(ws); col++) cells.push(text(ws, r, col));
    if (cells.some((x) => /name|instructor|teacher/i.test(x)) && cells.some((x) => /dep|degree|qualification|experience|speciali/i.test(x))) h = r;
  }
  if (!h) return { rows: [], problems: ['No "Name" column found.'] };
  const c = columns(ws, h, {
    name: /full\s*name|^name|instructor|teacher/i,
    rank: /rank|title|position\s*title/i,
    department: /^dep/i,
    degree: /degree|qualification|level/i,
    specialization: /speciali|field|background|major|education/i,
    experience: /experience|years/i,
    status: /status/i,
    past: /past|taught|previous|history/i,
    research: /^research/i,
    position: /^position$|^position\s*load/i,
    hdp: /^hdp/i,
    batch: /bach|batch/i,
    project: /project/i,
    qa: /qa|quality\s*assurance/i,
    maxLoad: /max/i,
    stdLoad: /standard|std/i,
    notes: /note|remark/i,
  });
  const rows: TeacherRow[] = [];
  for (let r = h + 1; r <= ws.rowCount; r++) {
    const raw = text(ws, r, c.name);
    if (!raw) continue;
    const { name, rank } = splitNameRank(raw);
    rows.push({
      row: r,
      name,
      rank: text(ws, r, c.rank) || rank,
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
      stdLoad: number(ws, r, c.stdLoad),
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

/** "Study Leave" / "Maternity Leave" in the over-load column → profile status. */
export function statusFromText(t: string): string {
  if (/maternity/i.test(t)) return 'Maternity Leave';
  if (/study/i.test(t)) return 'Study Leave';
  if (/leave/i.test(t)) return 'On Leave';
  if (/request/i.test(t)) return 'Requested';
  return '';
}
