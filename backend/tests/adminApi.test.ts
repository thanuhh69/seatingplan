import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';

describe('Phase 2 Admin Setup APIs', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let examCellToken: string;
  let facultyToken: string;
  let activeYearId: string;

  const createdIds = {
    academicYearIds: [] as string[],
    branchIds: [] as string[],
    sectionIds: [] as string[],
    studentIds: [] as string[],
    classroomIds: [] as string[],
    facultyIds: [] as string[],
    userIds: [] as string[]
  };

  async function loginAs(email: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email,
        password: process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123'
      }
    });
    expect(res.statusCode).toBe(200);
    return res.json().token as string;
  }

  beforeAll(async () => {
    app = buildApp();
    await app.ready();
    adminToken = await loginAs('admin@smartseat.edu');
    examCellToken = await loginAs('examcell@smartseat.edu');
    facultyToken = await loginAs('hod.cse@smartseat.edu');

    const prisma = getPrisma();
    const activeYear = await prisma.academicYear.findFirstOrThrow({
      where: { isActive: true }
    });
    activeYearId = activeYear.id;
  });

  afterAll(async () => {
    const prisma = getPrisma();
    // Clean up test records in FK-safe order so seeded DB remains clean
    if (createdIds.studentIds.length > 0) {
      await prisma.student.deleteMany({ where: { id: { in: createdIds.studentIds } } });
    }
    if (createdIds.sectionIds.length > 0) {
      await prisma.section.deleteMany({ where: { id: { in: createdIds.sectionIds } } });
    }
    if (createdIds.branchIds.length > 0) {
      await prisma.branch.deleteMany({ where: { id: { in: createdIds.branchIds } } });
    }
    if (createdIds.academicYearIds.length > 0) {
      await prisma.academicYear.deleteMany({ where: { id: { in: createdIds.academicYearIds } } });
    }
    if (createdIds.classroomIds.length > 0) {
      await prisma.classroom.deleteMany({ where: { id: { in: createdIds.classroomIds } } });
    }
    if (createdIds.facultyIds.length > 0) {
      await prisma.faculty.deleteMany({ where: { id: { in: createdIds.facultyIds } } });
    }
    if (createdIds.userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdIds.userIds } } });
    }
    // Clean up any bulk-imported test students matching our test prefix
    await prisma.student.deleteMany({
      where: { regNo: { startsWith: '99TST' } }
    });

    await app.close();
    await disconnectPrisma();
  });

  it('enforces role permissions: EXAM_CELL can read, only ADMIN can mutate', async () => {
    const examRead = await app.inject({
      method: 'GET',
      url: '/api/admin/students?page=1&pageSize=10',
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(examRead.statusCode).toBe(200);
    expect(examRead.json().items.length).toBe(10);
    expect(examRead.json().pagination.total).toBeGreaterThanOrEqual(300);

    const examWrite = await app.inject({
      method: 'POST',
      url: '/api/admin/academic-years',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { name: '2029-2030', startDate: '2029-07-01', endDate: '2030-05-31' }
    });
    expect(examWrite.statusCode).toBe(403);

    const facultyStudents = await app.inject({
      method: 'GET',
      url: '/api/admin/students',
      headers: { authorization: `Bearer ${facultyToken}` }
    });
    expect(facultyStudents.statusCode).toBe(403);
  });

  it('creates separate academic years, branches, and sections without overwriting existing years', async () => {
    const yearRes = await app.inject({
      method: 'POST',
      url: '/api/admin/academic-years',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: '2026-2027-TEST',
        startDate: '2026-07-01',
        endDate: '2027-05-31',
        isActive: false
      }
    });
    expect(yearRes.statusCode).toBe(201);
    const year = yearRes.json();
    createdIds.academicYearIds.push(year.id);

    const branchRes = await app.inject({
      method: 'POST',
      url: '/api/admin/branches',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        academicYearId: year.id,
        code: 'ai',
        name: 'Artificial Intelligence'
      }
    });
    expect(branchRes.statusCode).toBe(201);
    const branch = branchRes.json();
    expect(branch.code).toBe('AI');
    createdIds.branchIds.push(branch.id);

    const secRes = await app.inject({
      method: 'POST',
      url: '/api/admin/sections',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        branchId: branch.id,
        yearOfStudy: 1,
        name: 'a1'
      }
    });
    expect(secRes.statusCode).toBe(201);
    const section = secRes.json();
    expect(section.name).toBe('A1');
    createdIds.sectionIds.push(section.id);
  });

  it('previews CSV student import with row errors and bulk-commits valid rows', async () => {
    const csvText = [
      'reg_no,name,branch,section,year_of_study,dob,email',
      '99TST001,Test Student One,CSE,C1,2,2006-03-14,tst1@smartseat.edu',
      '99TST002,Test Student Two,ECE,E1,3,2005-07-22,',
      '99TST001,Duplicate Student,CSE,C1,2,2006-03-14,',
      '99TST003,Bad Date Student,CSE,C1,2,2006-02-30,'
    ].join('\n');

    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/admin/students/import/preview',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { academicYearId: activeYearId, csvText }
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json();
    expect(preview.totalRows).toBe(4);
    expect(preview.validCount).toBe(2);
    expect(preview.errorCount).toBe(2);

    // Commit without skipErrors should fail with 400
    const strictCommit = await app.inject({
      method: 'POST',
      url: '/api/admin/students/import/commit',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { academicYearId: activeYearId, csvText, skipErrors: false }
    });
    expect(strictCommit.statusCode).toBe(400);

    // Commit with skipErrors=true bulk-inserts the 2 valid students
    const commitRes = await app.inject({
      method: 'POST',
      url: '/api/admin/students/import/commit',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { academicYearId: activeYearId, csvText, skipErrors: true }
    });
    expect(commitRes.statusCode).toBe(201);
    expect(commitRes.json()).toMatchObject({
      insertedCount: 2,
      verifiedCount: 2,
      skippedErrorRows: 2,
      totalRows: 4
    });
    expect(commitRes.json().failedRows).toHaveLength(2);

    // Verify they exist and can be detained with history preserved on release
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/admin/students?academicYearId=${activeYearId}&search=99TST001`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(listRes.statusCode).toBe(200);
    const importedStudent = listRes.json().items[0];
    expect(importedStudent.regNo).toBe('99TST001');

    const detRes = await app.inject({
      method: 'POST',
      url: '/api/admin/detentions',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        studentId: importedStudent.id,
        fromDate: '2026-01-10',
        reason: 'Low attendance test'
      }
    });
    expect(detRes.statusCode).toBe(201);
    const detention = detRes.json();

    // Duplicate active detention rejected
    const dupDet = await app.inject({
      method: 'POST',
      url: '/api/admin/detentions',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        studentId: importedStudent.id,
        fromDate: '2026-01-11',
        reason: 'Duplicate detention'
      }
    });
    expect(dupDet.statusCode).toBe(409);

    // Release preserves detention record with active=false and toDate
    const relRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/detentions/${detention.id}/release`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { toDate: '2026-02-01' }
    });
    expect(relRes.statusCode).toBe(200);
    expect(relRes.json().active).toBe(false);
    expect(relRes.json().toDate).toContain('2026-02-01');
  });

  it('auto-calculates classroom total benches and capacity on create and update', async () => {
    const normalRes = await app.inject({
      method: 'POST',
      url: '/api/admin/classrooms',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'TST-101',
        building: 'Test Block',
        floor: 1,
        type: 'NORMAL',
        benchesPerColumn: [6, 5, 7],
        studentsPerBench: 2
      }
    });
    expect(normalRes.statusCode).toBe(201);
    const normalRoom = normalRes.json();
    createdIds.classroomIds.push(normalRoom.id);
    expect(normalRoom.numColumns).toBe(3);
    expect(normalRoom.totalBenches).toBe(18);
    expect(normalRoom.capacity).toBe(36);

    // Update columns and studentsPerBench
    const updateRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/classrooms/${normalRoom.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        benchesPerColumn: [7, 6, 7, 5],
        studentsPerBench: 3
      }
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json().numColumns).toBe(4);
    expect(updateRes.json().totalBenches).toBe(25);
    expect(updateRes.json().capacity).toBe(75);

    // Drawing hall always enforces 1 per bench
    const dhRes = await app.inject({
      method: 'POST',
      url: '/api/admin/classrooms',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'TST-DH1',
        building: 'Test Block',
        floor: 0,
        type: 'DRAWING_HALL',
        benchesPerColumn: [8, 7],
        studentsPerBench: 3
      }
    });
    expect(dhRes.statusCode).toBe(201);
    const dhRoom = dhRes.json();
    createdIds.classroomIds.push(dhRoom.id);
    expect(dhRoom.studentsPerBench).toBe(1);
    expect(dhRoom.totalBenches).toBe(15);
    expect(dhRoom.capacity).toBe(15);
  });

  it('creates, updates, and authenticates faculty accounts with report permissions', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/faculty',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Prof. Test Faculty',
        email: 'test.faculty@smartseat.edu',
        role: 'INVIGILATOR',
        password: 'TestFaculty@123',
        reportPermission: {
          canViewMaster: false,
          canViewRoomPdf: true,
          canViewAttendance: true,
          canViewStudentList: false,
          branchOnly: true
        }
      }
    });
    expect(createRes.statusCode).toBe(201);
    const fac = createRes.json();
    createdIds.facultyIds.push(fac.id);
    if (fac.userId) createdIds.userIds.push(fac.userId);
    expect(fac.reportPermission.canViewAttendance).toBe(true);

    // Verify new faculty account can sign in
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'test.faculty@smartseat.edu', password: 'TestFaculty@123' }
    });
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.json().user.role).toBe('FACULTY');
  });
});
