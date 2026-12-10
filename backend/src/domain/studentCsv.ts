import { parse } from 'csv-parse/sync';
import { z } from 'zod';

export interface CsvSectionLookup {
  branchId: string;
  branchCode: string;
  sectionId: string;
  sectionName: string;
  yearOfStudy: number;
}

export interface ParsedStudentRow {
  rowNumber: number; // 1-based row number in CSV (header = row 1, first data row = row 2)
  regNo: string;
  name: string;
  branchCode: string;
  sectionName: string;
  yearOfStudy: number;
  dob: string; // YYYY-MM-DD
  email: string | null;
  branchId?: string;
  sectionId?: string;
  errors: string[];
}

export interface StudentCsvPreviewResult {
  totalRows: number;
  validCount: number;
  errorCount: number;
  rows: ParsedStudentRow[];
}

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(val: string): boolean {
  if (!isoDateRegex.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const rawRowSchema = z.object({
  regNo: z
    .string()
    .trim()
    .min(2, 'Register number must be at least 2 characters')
    .max(32, 'Register number is too long')
    .regex(/^[A-Za-z0-9_-]+$/, 'Register number must contain only letters, digits, - or _'),
  name: z.string().trim().min(2, 'Name is required').max(120, 'Name is too long'),
  branchCode: z.string().trim().min(1, 'Branch code is required'),
  sectionName: z.string().trim().min(1, 'Section is required'),
  yearOfStudy: z.coerce
    .number()
    .int('Year of study must be an integer')
    .min(1, 'Year of study must be between 1 and 6')
    .max(6, 'Year of study must be between 1 and 6'),
  dob: z
    .string()
    .trim()
    .refine(isValidIsoDate, 'Date of birth must be a valid YYYY-MM-DD date'),
  email: z
    .string()
    .trim()
    .optional()
    .default('')
    .refine(
      (v) => v === '' || z.string().email().safeParse(v).success,
      'Email must be a valid email address'
    )
});

function normalizeHeader(header: string): string {
  const cleaned = header.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const map: Record<string, string> = {
    regno: 'regNo',
    registerno: 'regNo',
    registernumber: 'regNo',
    rollno: 'regNo',
    rollnumber: 'regNo',
    name: 'name',
    studentname: 'name',
    fullname: 'name',
    branch: 'branchCode',
    branchcode: 'branchCode',
    dept: 'branchCode',
    department: 'branchCode',
    section: 'sectionName',
    sectionname: 'sectionName',
    year: 'yearOfStudy',
    yearofstudy: 'yearOfStudy',
    dob: 'dob',
    dateofbirth: 'dob',
    email: 'email',
    emailaddress: 'email'
  };
  return map[cleaned] ?? header.trim();
}

export function parseAndValidateStudentCsv(
  csvText: string,
  sectionLookups: CsvSectionLookup[],
  existingRegNos: Set<string>
): StudentCsvPreviewResult {
  const trimmed = csvText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('CSV content is empty');
  }

  let rawRecords: Array<Record<string, string>>;
  try {
    rawRecords = parse(trimmed, {
      columns: (headers: string[]) => headers.map(normalizeHeader),
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true
    }) as Array<Record<string, string>>;
  } catch (err) {
    throw new Error(
      `Invalid CSV syntax: ${err instanceof Error ? err.message : 'Unable to parse CSV'}`
    );
  }

  if (rawRecords.length === 0) {
    throw new Error('CSV contains headers only and no student rows');
  }

  const requiredColumns = ['regNo', 'name', 'branchCode', 'sectionName', 'yearOfStudy', 'dob'];
  const presentKeys = new Set(Object.keys(rawRecords[0] ?? {}));
  const missingCols = requiredColumns.filter((col) => !presentKeys.has(col));
  if (missingCols.length > 0) {
    throw new Error(
      `Missing required CSV column(s): ${missingCols.join(', ')}. Expected headers: reg_no, name, branch, section, year_of_study, dob, email (optional)`
    );
  }

  // Build fast lookup maps
  const branchCodes = new Set(sectionLookups.map((s) => s.branchCode.toUpperCase()));
  const sectionMap = new Map<string, CsvSectionLookup>();
  for (const s of sectionLookups) {
    const key = `${s.branchCode.toUpperCase()}|${s.yearOfStudy}|${s.sectionName.toUpperCase()}`;
    sectionMap.set(key, s);
  }

  const seenInCsv = new Map<string, number>();
  const rows: ParsedStudentRow[] = [];

  rawRecords.forEach((record, index) => {
    const rowNumber = index + 2; // Row 1 is CSV header
    const errors: string[] = [];

    const parsed = rawRowSchema.safeParse({
      regNo: record.regNo ?? '',
      name: record.name ?? '',
      branchCode: record.branchCode ?? '',
      sectionName: record.sectionName ?? '',
      yearOfStudy: record.yearOfStudy ?? '',
      dob: record.dob ?? '',
      email: record.email ?? ''
    });

    const regNoUpper = (record.regNo ?? '').trim().toUpperCase();
    const branchCodeUpper = (record.branchCode ?? '').trim().toUpperCase();
    const sectionNameUpper = (record.sectionName ?? '').trim().toUpperCase();
    const yearNum = Number(record.yearOfStudy);

    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push(issue.message);
      }
    }

    if (regNoUpper) {
      const firstRow = seenInCsv.get(regNoUpper);
      if (firstRow !== undefined) {
        errors.push(`Duplicate register number in CSV (first seen at row ${firstRow})`);
      } else {
        seenInCsv.set(regNoUpper, rowNumber);
      }

      if (existingRegNos.has(regNoUpper)) {
        errors.push(`Register number "${regNoUpper}" already exists in this academic year`);
      }
    }

    let matchedSection: CsvSectionLookup | undefined;
    if (branchCodeUpper && Number.isInteger(yearNum) && sectionNameUpper) {
      if (!branchCodes.has(branchCodeUpper)) {
        errors.push(`Branch "${branchCodeUpper}" does not exist in the selected academic year`);
      } else {
        matchedSection = sectionMap.get(`${branchCodeUpper}|${yearNum}|${sectionNameUpper}`);
        if (!matchedSection) {
          errors.push(
            `Section "${sectionNameUpper}" for ${branchCodeUpper} Year ${yearNum} does not exist`
          );
        }
      }
    }

    rows.push({
      rowNumber,
      regNo: regNoUpper,
      name: (record.name ?? '').trim(),
      branchCode: branchCodeUpper,
      sectionName: matchedSection?.sectionName ?? (record.sectionName ?? '').trim(),
      yearOfStudy: Number.isInteger(yearNum) ? yearNum : 0,
      dob: (record.dob ?? '').trim(),
      email: (record.email ?? '').trim() || null,
      branchId: matchedSection?.branchId,
      sectionId: matchedSection?.sectionId,
      errors
    });
  });

  const errorCount = rows.filter((r) => r.errors.length > 0).length;
  return {
    totalRows: rows.length,
    validCount: rows.length - errorCount,
    errorCount,
    rows
  };
}
