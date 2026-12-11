import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import {
  parseAndValidateStudentCsv,
  parseExcelBufferToCsvText,
  type CsvSectionLookup
} from '../src/domain/studentCsv.js';

const LOOKUPS: CsvSectionLookup[] = [
  { branchId: 'b-cse', branchCode: 'CSE', sectionId: 's-c1-2', sectionName: 'C1', yearOfStudy: 2 },
  { branchId: 'b-cse', branchCode: 'CSE', sectionId: 's-c2-2', sectionName: 'C2', yearOfStudy: 2 },
  { branchId: 'b-ece', branchCode: 'ECE', sectionId: 's-e1-3', sectionName: 'E1', yearOfStudy: 3 }
];

describe('Student CSV parser and validator', () => {
  it('parses valid rows with flexible headers and optional emails', () => {
    const csv = [
      'reg_no,student_name,branch,section,year_of_study,date_of_birth,email',
      '24CSE901,Aarav Sharma,cse,c1,2,2006-04-12,aarav@college.edu',
      '23ECE902,Diya Nair,ECE,E1,3,2005-11-28,'
    ].join('\n');

    const res = parseAndValidateStudentCsv(csv, LOOKUPS, new Set(['24CSE001']));
    expect(res.totalRows).toBe(2);
    expect(res.validCount).toBe(2);
    expect(res.errorCount).toBe(0);
    expect(res.rows[0]).toMatchObject({
      rowNumber: 2,
      regNo: '24CSE901',
      branchId: 'b-cse',
      sectionId: 's-c1-2',
      email: 'aarav@college.edu',
      errors: []
    });
    expect(res.rows[1]).toMatchObject({
      rowNumber: 3,
      regNo: '23ECE902',
      branchId: 'b-ece',
      sectionId: 's-e1-3',
      email: null,
      errors: []
    });
  });

  it('reports row-level errors for duplicates, existing regNos, invalid dates, and missing sections', () => {
    const csv = [
      'reg_no,name,branch,section,year_of_study,dob,email',
      '24CSE901,Valid One,CSE,C1,2,2006-05-15,valid@college.edu',
      '24CSE901,Duplicate In File,CSE,C1,2,2006-05-16,',
      '24CSE001,Already In DB,CSE,C1,2,2006-05-17,',
      '24CSE904,Bad Date,CSE,C1,2,2006-02-30,bad-email',
      '24CIV905,Unknown Branch,CIVIL,A1,2,2006-01-10,',
      '24CSE906,Missing Section,CSE,C9,2,2006-01-10,'
    ].join('\n');

    const res = parseAndValidateStudentCsv(csv, LOOKUPS, new Set(['24CSE001']));
    expect(res.totalRows).toBe(6);
    expect(res.validCount).toBe(1);
    expect(res.errorCount).toBe(5);

    expect(res.rows[1].errors.join(' ')).toMatch(/Duplicate register number in file \(first seen at row 2\)/);
    expect(res.rows[2].errors.join(' ')).toMatch(/already exists in this academic year/);
    expect(res.rows[3].errors.join(' ')).toMatch(/YYYY-MM-DD/);
    expect(res.rows[3].errors.join(' ')).toMatch(/valid email/i);
    expect(res.rows[4].errors.join(' ')).toMatch(/Branch "CIVIL" does not exist/);
    expect(res.rows[5].errors.join(' ')).toMatch(/Section "C9" for CSE Year 2 does not exist/);
  });

  it('throws clear errors for empty CSV or missing required columns', () => {
    expect(() => parseAndValidateStudentCsv('   ', LOOKUPS, new Set())).toThrow(/empty/i);
    expect(() =>
      parseAndValidateStudentCsv('reg_no,name\n24CSE901,Only Two Cols', LOOKUPS, new Set())
    ).toThrow(/Missing required CSV column/);
  });

  it('parses an uploaded Excel (.xlsx) workbook accurately including Date cells and column mapping', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow(['reg_no', 'name', 'branch', 'section', 'year_of_study', 'dob', 'email']);
    ws.addRow(['24CSE950', 'Meera Joshi', 'CSE', 'C1', 2, new Date(Date.UTC(2006, 3, 18)), 'meera@college.edu']);
    ws.addRow(['24CSE951', 'Vikram Rao', 'CSE', 'C2', 2, '2006-07-09', '']);

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const csvText = await parseExcelBufferToCsvText(buf);
    const res = parseAndValidateStudentCsv(csvText, LOOKUPS, new Set());

    expect(res.totalRows).toBe(2);
    expect(res.validCount).toBe(2);
    expect(res.errorCount).toBe(0);
    expect(res.detectedColumns.map((c) => c.mappedField)).toEqual([
      'regNo',
      'name',
      'branchCode',
      'sectionName',
      'yearOfStudy',
      'dob',
      'email'
    ]);
    expect(res.rows[0].dob).toBe('2006-04-18');
    expect(res.rows[1].regNo).toBe('24CSE951');
  });
});
