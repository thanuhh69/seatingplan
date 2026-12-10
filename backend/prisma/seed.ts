import { PrismaClient, ClassroomType, FacultyRole, UserRole, Prisma } from '@prisma/client';
import bcrypt from 'bcrypt';
import '../src/config/env.js';
import { calculateClassroomCapacity } from '../src/domain/capacity.js';
import { generateSeatingInMemory } from '../src/domain/seatingEngine.js';
import { validateSeatingPlan } from '../src/domain/seatingValidator.js';
import { DEFAULT_PRIORITY_CONFIG } from '../src/domain/examRules.js';

const prisma = new PrismaClient();

const FIRST_NAMES = [
  'Aarav', 'Aditi', 'Akash', 'Ananya', 'Arjun', 'Bhavna', 'Chaitanya', 'Deepika',
  'Dev', 'Divya', 'Gaurav', 'Harsha', 'Ishaan', 'Janhvi', 'Karthik', 'Kavya',
  'Lakshmi', 'Manish', 'Meera', 'Nikhil', 'Nisha', 'Pranav', 'Priya', 'Rahul',
  'Riya', 'Rohan', 'Sahana', 'Sameer', 'Shreya', 'Siddharth', 'Sneha', 'Tanvi',
  'Varun', 'Vidya', 'Vikram', 'Yash'
];

const LAST_NAMES = [
  'Sharma', 'Verma', 'Reddy', 'Nair', 'Patel', 'Kulkarni', 'Iyer', 'Menon',
  'Rao', 'Gupta', 'Joshi', 'Desai', 'Singh', 'Mehta', 'Bhat', 'Choudhary',
  'Das', 'Pillai', 'Shetty', 'Agarwal'
];

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

export async function seedDatabase(client: PrismaClient = prisma): Promise<{
  academicYear: string;
  branches: number;
  sections: number;
  students: number;
  detentions: number;
  classrooms: number;
  faculty: number;
  users: number;
}> {
  const demoPassword = process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123';
  const passwordHash = await bcrypt.hash(demoPassword, 10);

  // 1. Academic Year (idempotent upsert)
  const academicYear = await client.academicYear.upsert({
    where: { name: '2025-2026' },
    update: { isActive: true },
    create: {
      name: '2025-2026',
      startDate: new Date('2025-07-01T00:00:00.000Z'),
      endDate: new Date('2026-05-31T00:00:00.000Z'),
      isActive: true
    }
  });

  // 2. Branches (3 branches)
  const branchSpecs = [
    { code: 'CSE', name: 'Computer Science and Engineering', prefix: 'C' },
    { code: 'ECE', name: 'Electronics and Communication Engineering', prefix: 'E' },
    { code: 'MECH', name: 'Mechanical Engineering', prefix: 'M' }
  ];

  const branchesByCode = new Map<string, { id: string; code: string; prefix: string }>();
  for (const spec of branchSpecs) {
    const branch = await client.branch.upsert({
      where: {
        academicYearId_code: {
          academicYearId: academicYear.id,
          code: spec.code
        }
      },
      update: { name: spec.name },
      create: {
        academicYearId: academicYear.id,
        code: spec.code,
        name: spec.name
      }
    });
    branchesByCode.set(spec.code, { id: branch.id, code: spec.code, prefix: spec.prefix });
  }

  // 3. Sections across 3 years (Year 2, Year 3, Year 4; 2 sections per branch-year = 18 sections)
  const years = [2, 3, 4] as const;
  const sectionsByKey = new Map<string, string>();

  for (const spec of branchSpecs) {
    const branch = branchesByCode.get(spec.code)!;
    for (const year of years) {
      for (const secIdx of [1, 2]) {
        const secName = `${spec.prefix}${secIdx}`;
        const section = await client.section.upsert({
          where: {
            branchId_yearOfStudy_name: {
              branchId: branch.id,
              yearOfStudy: year,
              name: secName
            }
          },
          update: {},
          create: {
            branchId: branch.id,
            yearOfStudy: year,
            name: secName
          }
        });
        sectionsByKey.set(`${spec.code}:${year}:${secIdx}`, section.id);
      }
    }
  }

  // 4. Core Users: 1 ADMIN, 1 EXAM_CELL
  const adminUser = await client.user.upsert({
    where: { email: 'admin@smartseat.edu' },
    update: { name: 'System Administrator', role: UserRole.ADMIN, isActive: true },
    create: {
      email: 'admin@smartseat.edu',
      name: 'System Administrator',
      passwordHash,
      role: UserRole.ADMIN
    }
  });

  const examCellUser = await client.user.upsert({
    where: { email: 'examcell@smartseat.edu' },
    update: { name: 'Examination Cell Controller', role: UserRole.EXAM_CELL, isActive: true },
    create: {
      email: 'examcell@smartseat.edu',
      name: 'Examination Cell Controller',
      passwordHash,
      role: UserRole.EXAM_CELL
    }
  });

  // 5. 10 Faculty (including 3 HODs, 5 Invigilators, 2 Faculty) with linked FACULTY accounts
  const facultySpecs: Array<{
    name: string;
    email: string;
    role: FacultyRole;
    branchCode: string;
  }> = [
    { name: 'Dr. Kavitha Subramanian', email: 'hod.cse@smartseat.edu', role: FacultyRole.HOD, branchCode: 'CSE' },
    { name: 'Dr. Rajeshwar Rao', email: 'hod.ece@smartseat.edu', role: FacultyRole.HOD, branchCode: 'ECE' },
    { name: 'Dr. Mahesh Kulkarni', email: 'hod.mech@smartseat.edu', role: FacultyRole.HOD, branchCode: 'MECH' },
    { name: 'Prof. Anjali Deshmukh', email: 'anjali.cse@smartseat.edu', role: FacultyRole.INVIGILATOR, branchCode: 'CSE' },
    { name: 'Prof. Suresh Babu', email: 'suresh.cse@smartseat.edu', role: FacultyRole.INVIGILATOR, branchCode: 'CSE' },
    { name: 'Prof. Meenakshi Iyer', email: 'meenakshi.ece@smartseat.edu', role: FacultyRole.INVIGILATOR, branchCode: 'ECE' },
    { name: 'Prof. Vinod Nair', email: 'vinod.ece@smartseat.edu', role: FacultyRole.INVIGILATOR, branchCode: 'ECE' },
    { name: 'Prof. Prakash Shetty', email: 'prakash.mech@smartseat.edu', role: FacultyRole.INVIGILATOR, branchCode: 'MECH' },
    { name: 'Prof. Deepa Menon', email: 'deepa.cse@smartseat.edu', role: FacultyRole.FACULTY, branchCode: 'CSE' },
    { name: 'Prof. Harish Patel', email: 'harish.mech@smartseat.edu', role: FacultyRole.FACULTY, branchCode: 'MECH' }
  ];

  for (const f of facultySpecs) {
    const branchId = branchesByCode.get(f.branchCode)!.id;
    const facUser = await client.user.upsert({
      where: { email: f.email },
      update: { name: f.name, role: UserRole.FACULTY, isActive: true },
      create: {
        email: f.email,
        name: f.name,
        passwordHash,
        role: UserRole.FACULTY
      }
    });

    const faculty = await client.faculty.upsert({
      where: { email: f.email },
      update: {
        name: f.name,
        role: f.role,
        branchId,
        userId: facUser.id,
        isActive: true
      },
      create: {
        name: f.name,
        email: f.email,
        role: f.role,
        branchId,
        userId: facUser.id
      }
    });

    const isHod = f.role === FacultyRole.HOD;
    await client.facultyReportPermission.upsert({
      where: { facultyId: faculty.id },
      update: {
        canViewMaster: isHod,
        canViewRoomPdf: true,
        canViewAttendance: isHod,
        canViewStudentList: isHod,
        branchOnly: true
      },
      create: {
        facultyId: faculty.id,
        canViewMaster: isHod,
        canViewRoomPdf: true,
        canViewAttendance: isHod,
        canViewStudentList: isHod,
        branchOnly: true
      }
    });
  }

  // 6. 8 Classrooms with unequal columns including 1 Drawing Hall
  const roomSpecs: Array<{
    name: string;
    building: string;
    floor: number;
    type: ClassroomType;
    benchesPerColumn: number[];
    studentsPerBench: number;
    notes?: string;
  }> = [
    { name: 'A-101', building: 'Main Block', floor: 0, type: ClassroomType.NORMAL, benchesPerColumn: [6, 5, 7], studentsPerBench: 2 },
    { name: 'A-102', building: 'Main Block', floor: 0, type: ClassroomType.NORMAL, benchesPerColumn: [7, 6, 7], studentsPerBench: 3 },
    { name: 'A-201', building: 'Main Block', floor: 1, type: ClassroomType.NORMAL, benchesPerColumn: [6, 7, 5, 6], studentsPerBench: 2 },
    { name: 'A-202', building: 'Main Block', floor: 1, type: ClassroomType.NORMAL, benchesPerColumn: [5, 6, 6, 5], studentsPerBench: 3 },
    { name: 'B-101', building: 'Science Block', floor: 0, type: ClassroomType.NORMAL, benchesPerColumn: [8, 7, 6], studentsPerBench: 2 },
    { name: 'B-201', building: 'Science Block', floor: 1, type: ClassroomType.NORMAL, benchesPerColumn: [6, 8, 7], studentsPerBench: 3 },
    { name: 'B-301', building: 'Science Block', floor: 2, type: ClassroomType.NORMAL, benchesPerColumn: [7, 6, 5, 7], studentsPerBench: 2 },
    {
      name: 'DH-01',
      building: 'Workshop Block',
      floor: 0,
      type: ClassroomType.DRAWING_HALL,
      benchesPerColumn: [10, 8, 10, 8],
      studentsPerBench: 1,
      notes: 'Engineering Drawing Hall — strictly 1 student per bench'
    }
  ];

  for (const room of roomSpecs) {
    const calc = calculateClassroomCapacity({
      type: room.type,
      benchesPerColumn: room.benchesPerColumn,
      studentsPerBench: room.studentsPerBench
    });

    await client.classroom.upsert({
      where: { name: room.name },
      update: {
        building: room.building,
        floor: room.floor,
        type: room.type,
        numColumns: calc.numColumns,
        benchesPerColumn: room.benchesPerColumn,
        studentsPerBench: calc.studentsPerBench,
        totalBenches: calc.totalBenches,
        capacity: calc.physicalCapacity,
        isAvailable: true,
        notes: room.notes ?? null
      },
      create: {
        name: room.name,
        building: room.building,
        floor: room.floor,
        type: room.type,
        numColumns: calc.numColumns,
        benchesPerColumn: room.benchesPerColumn,
        studentsPerBench: calc.studentsPerBench,
        totalBenches: calc.totalBenches,
        capacity: calc.physicalCapacity,
        isAvailable: true,
        notes: room.notes ?? null
      }
    });
  }

  // 7. 300 Students across 3 branches x 3 years (Year 2: 34, Year 3: 33, Year 4: 33 per branch = 100/branch = 300 total)
  const yearCounts: Record<number, { count: number; cohortPrefix: string; birthYear: number }> = {
    2: { count: 34, cohortPrefix: '24', birthYear: 2006 },
    3: { count: 33, cohortPrefix: '23', birthYear: 2005 },
    4: { count: 33, cohortPrefix: '22', birthYear: 2004 }
  };

  const studentRows: Array<{
    academicYearId: string;
    regNo: string;
    name: string;
    branchId: string;
    sectionId: string;
    yearOfStudy: number;
    dob: Date;
    email: string;
  }> = [];

  let globalIdx = 0;
  for (const spec of branchSpecs) {
    const branch = branchesByCode.get(spec.code)!;
    for (const year of years) {
      const cfg = yearCounts[year];
      const half = Math.ceil(cfg.count / 2);
      for (let i = 1; i <= cfg.count; i++) {
        const secIdx = i <= half ? 1 : 2;
        const sectionId = sectionsByKey.get(`${spec.code}:${year}:${secIdx}`)!;
        const regNo = `${cfg.cohortPrefix}${spec.code}${pad3(i)}`;
        const first = FIRST_NAMES[globalIdx % FIRST_NAMES.length];
        const last = LAST_NAMES[Math.floor(globalIdx / FIRST_NAMES.length) % LAST_NAMES.length];
        const month = (globalIdx % 12) + 1;
        const day = (globalIdx % 28) + 1;
        const dobStr = `${cfg.birthYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00.000Z`;

        studentRows.push({
          academicYearId: academicYear.id,
          regNo,
          name: `${first} ${last}`,
          branchId: branch.id,
          sectionId,
          yearOfStudy: year,
          dob: new Date(dobStr),
          email: `${regNo.toLowerCase()}@student.smartseat.edu`
        });
        globalIdx++;
      }
    }
  }

  // Bulk insert students (skipDuplicates makes re-running seed idempotent)
  await client.student.createMany({
    data: studentRows,
    skipDuplicates: true
  });

  // 8. Seed 6 sample detention records (2 per branch) if none exist yet
  const existingDetentions = await client.detention.count();
  if (existingDetentions === 0) {
    const sampleDetainedRegNos = [
      '24CSE005', '23CSE012',
      '24ECE008', '22ECE019',
      '23MECH004', '22MECH021'
    ];
    const detainedStudents = await client.student.findMany({
      where: {
        academicYearId: academicYear.id,
        regNo: { in: sampleDetainedRegNos }
      },
      select: { id: true, regNo: true }
    });

    await client.detention.createMany({
      data: detainedStudents.map((s) => ({
        studentId: s.id,
        fromDate: new Date('2025-10-15T00:00:00.000Z'),
        reason: 'Attendance shortage below 75%',
        active: true,
        createdById: adminUser.id
      }))
    });
  }

  // 9. Seed a ready-to-view Published Mixed-Year Demo Exam & Seating Plan (idempotent)
  const demoExamName = 'B.Tech Mid-1 Examination (Live Demo)';
  const existingDemoExam = await client.exam.findFirst({
    where: { academicYearId: academicYear.id, name: demoExamName }
  });

  if (!existingDemoExam) {
    const cseBranch = branchesByCode.get('CSE')!;
    const eceBranch = branchesByCode.get('ECE')!;
    const mechBranch = branchesByCode.get('MECH')!;

    const cseY2Secs = [sectionsByKey.get('CSE:2:1')!, sectionsByKey.get('CSE:2:2')!];
    const eceY3Secs = [sectionsByKey.get('ECE:3:1')!, sectionsByKey.get('ECE:3:2')!];
    const mechY4Secs = [sectionsByKey.get('MECH:4:1')!, sectionsByKey.get('MECH:4:2')!];

    const demoRooms = await client.classroom.findMany({
      where: { name: { in: ['A-102', 'A-202', 'DH-01'] } },
      orderBy: [{ floor: 'asc' }, { name: 'asc' }]
    });
    const invigilators = await client.faculty.findMany({
      where: {
        email: {
          in: ['anjali.cse@smartseat.edu', 'meenakshi.ece@smartseat.edu', 'prakash.mech@smartseat.edu']
        }
      },
      orderBy: { email: 'asc' }
    });

    const demoExam = await client.exam.create({
      data: {
        academicYearId: academicYear.id,
        name: demoExamName,
        type: 'MID1',
        date: new Date('2026-10-15T00:00:00.000Z'),
        session: 'FN',
        startTime: '09:30',
        endTime: '12:30',
        subjectMode: 'DIFFERENT_SUBJECTS',
        createdById: examCellUser.id,
        groups: {
          create: [
            {
              branchId: cseBranch.id,
              yearOfStudy: 2,
              subjectCode: 'CS201',
              subjectName: 'Data Structures',
              sections: { create: cseY2Secs.map((sectionId) => ({ sectionId })) }
            },
            {
              branchId: eceBranch.id,
              yearOfStudy: 3,
              subjectCode: 'EC301',
              subjectName: 'Digital Signal Processing',
              sections: { create: eceY3Secs.map((sectionId) => ({ sectionId })) }
            },
            {
              branchId: mechBranch.id,
              yearOfStudy: 4,
              subjectCode: 'ME401',
              subjectName: 'CAD & Manufacturing',
              sections: { create: mechY4Secs.map((sectionId) => ({ sectionId })) }
            }
          ]
        },
        rooms: {
          create: demoRooms.map((r, idx) => ({
            roomId: r.id,
            priorityOrder: idx + 1,
            invigilatorId: invigilators[idx]?.id ?? null
          }))
        }
      },
      include: {
        groups: { include: { sections: true } },
        rooms: {
          include: { room: true, invigilator: true },
          orderBy: { priorityOrder: 'asc' }
        }
      }
    });

    const allSecIds = demoExam.groups.flatMap((g) => g.sections.map((s) => s.sectionId));
    const examStudents = await client.student.findMany({
      where: { academicYearId: academicYear.id, sectionId: { in: allSecIds } },
      orderBy: { regNo: 'asc' },
      include: { detentions: { where: { active: true }, select: { id: true } } }
    });

    const secToGroup = new Map<string, { id: string; subjectCode: string }>();
    for (const g of demoExam.groups) {
      for (const s of g.sections) {
        secToGroup.set(s.sectionId, { id: g.id, subjectCode: g.subjectCode });
      }
    }

    const eligibleByGroup = new Map<
      string,
      Array<{ studentId: string; regNo: string; examGroupId: string; subjectCode: string }>
    >();
    const eligibleIds: string[] = [];
    const detainedIds: string[] = [];

    for (const st of examStudents) {
      const grp = secToGroup.get(st.sectionId);
      if (!grp) continue;
      if (!st.isActive || st.detentions.length > 0) {
        detainedIds.push(st.id);
      } else {
        eligibleIds.push(st.id);
        const list = eligibleByGroup.get(grp.id) ?? [];
        list.push({
          studentId: st.id,
          regNo: st.regNo,
          examGroupId: grp.id,
          subjectCode: grp.subjectCode
        });
        eligibleByGroup.set(grp.id, list);
      }
    }

    const engineOut = generateSeatingInMemory({
      subjectMode: 'DIFFERENT_SUBJECTS',
      groups: demoExam.groups.map((g) => ({
        groupId: g.id,
        subjectCode: g.subjectCode,
        students: eligibleByGroup.get(g.id) ?? []
      })),
      rooms: demoExam.rooms.map((er) => ({
        roomId: er.room.id,
        name: er.room.name,
        building: er.room.building,
        floor: er.room.floor,
        type: er.room.type,
        benchesPerColumn: er.room.benchesPerColumn,
        studentsPerBench: er.room.studentsPerBench,
        priorityOrder: er.priorityOrder
      })),
      priority: DEFAULT_PRIORITY_CONFIG
    });

    const validation = validateSeatingPlan({
      subjectMode: 'DIFFERENT_SUBJECTS',
      eligibleStudentIds: eligibleIds,
      detainedStudentIds: detainedIds,
      rooms: demoExam.rooms.map((er) => ({
        roomId: er.room.id,
        name: er.room.name,
        type: er.room.type,
        benchesPerColumn: er.room.benchesPerColumn,
        studentsPerBench: er.room.studentsPerBench,
        capacity: er.room.capacity
      })),
      blockedBenches: [],
      roomConflicts: [],
      allocations: engineOut.allocations
    });

    const roomSnapshot = demoExam.rooms.map((er) => ({
      roomId: er.room.id,
      name: er.room.name,
      building: er.room.building,
      floor: er.room.floor,
      type: er.room.type,
      numColumns: er.room.numColumns,
      benchesPerColumn: er.room.benchesPerColumn,
      studentsPerBench: er.room.studentsPerBench,
      totalBenches: er.room.totalBenches,
      capacity: er.room.capacity,
      priorityOrder: er.priorityOrder,
      invigilatorId: er.invigilatorId,
      invigilatorName: er.invigilator?.name ?? null,
      invigilatorEmail: er.invigilator?.email ?? null
    }));

    const now = new Date();
    const publishedPlan = await client.seatingPlan.create({
      data: {
        examId: demoExam.id,
        version: 1,
        status: 'PUBLISHED',
        createdById: examCellUser.id,
        approvedById: examCellUser.id,
        approvedAt: now,
        publishedById: examCellUser.id,
        publishedAt: now,
        priorityJson: DEFAULT_PRIORITY_CONFIG as unknown as Prisma.InputJsonValue,
        roomSnapshotJson: roomSnapshot as unknown as Prisma.InputJsonValue,
        validationJson: validation as unknown as Prisma.InputJsonValue
      }
    });

    await client.allocation.createMany({
      data: engineOut.allocations.map((a) => ({
        planId: publishedPlan.id,
        studentId: a.studentId,
        roomId: a.roomId,
        examGroupId: a.examGroupId,
        columnNo: a.columnNo,
        benchNo: a.benchNo,
        seatNo: a.seatNo
      }))
    });
  }

  const [branches, sections, students, detentions, classrooms, faculty, users] =
    await Promise.all([
      client.branch.count(),
      client.section.count(),
      client.student.count(),
      client.detention.count(),
      client.classroom.count(),
      client.faculty.count(),
      client.user.count()
    ]);

  return {
    academicYear: academicYear.name,
    branches,
    sections,
    students,
    detentions,
    classrooms,
    faculty,
    users
  };
}

// Run when invoked directly via tsx prisma/seed.ts
const isMain = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isMain) {
  seedDatabase()
    .then((summary) => {
      console.log('SmartSeat seed completed:', summary);
    })
    .catch((err) => {
      console.error('SmartSeat seed failed:', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
