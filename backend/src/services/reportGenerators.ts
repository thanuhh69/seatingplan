import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import type { PlanReportBundle, ReportStudentAllocation } from './reportData.js';
import type { RoomSnapshotEntry } from '../routes/plans.js';
import { buildZipBuffer } from '../lib/zipBuilder.js';

function collectPdf(render: (doc: PDFKit.PDFDocument) => void, layout: 'portrait' | 'landscape' = 'portrait'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout, margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    render(doc);
    doc.end();
  });
}

function formatRoomInvigilatorsLabel(room: RoomSnapshotEntry): string {
  if (room.invigilators && room.invigilators.length > 0) {
    return room.invigilators
      .slice()
      .sort((a, b) => a.slotNo - b.slotNo)
      .map((i) => `${i.name}${i.role === 'CHIEF_INVIGILATOR' ? ' (Chief)' : ''}`)
      .join(', ');
  }
  return room.invigilatorName ?? '______________________';
}

function drawReportHeader(doc: PDFKit.PDFDocument, bundle: PlanReportBundle, title: string): void {
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#0f172a').text('SMARTSEAT — EXAMINATION CELL', { align: 'center' });
  doc.fontSize(11).text(title, { align: 'center' });
  doc.moveDown(0.3);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#334155')
    .text(
      `Exam: ${bundle.exam.name} (${bundle.exam.type})  |  Date: ${bundle.exam.date}  |  Session: ${bundle.exam.session} (${bundle.exam.startTime}–${bundle.exam.endTime})  |  Plan v${bundle.version} (${bundle.status})${
        bundle.patternName ? `  |  Pattern: ${bundle.patternName}` : ''
      }`,
      { align: 'center' }
    );
  if (bundle.branchFilterCode) {
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#4338ca').text(`Branch Scope: ${bundle.branchFilterCode} ONLY`, { align: 'center' });
  }
  doc.moveDown(0.6);
  doc.strokeColor('#cbd5e1').lineWidth(0.75).moveTo(36, doc.y).lineTo(doc.page.width - 36, doc.y).stroke();
  doc.moveDown(0.6);
}

function drawSimpleTable(
  doc: PDFKit.PDFDocument,
  headers: Array<{ label: string; width: number }>,
  rows: string[][]
): void {
  const startX = 36;
  const rowHeight = 18;
  const bottomLimit = doc.page.height - 48;

  const drawHeaderRow = () => {
    let x = startX;
    const y = doc.y;
    doc.rect(startX, y, headers.reduce((s, h) => s + h.width, 0), rowHeight).fill('#f1f5f9');
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(8.5);
    for (const h of headers) {
      doc.text(h.label, x + 4, y + 5, { width: h.width - 8, ellipsis: true, lineBreak: false });
      x += h.width;
    }
    doc.y = y + rowHeight;
  };

  drawHeaderRow();
  doc.font('Helvetica').fontSize(8.5).fillColor('#1e293b');

  for (const row of rows) {
    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      drawHeaderRow();
      doc.font('Helvetica').fontSize(8.5).fillColor('#1e293b');
    }
    let x = startX;
    const y = doc.y;
    for (let i = 0; i < headers.length; i++) {
      doc.text(row[i] ?? '', x + 4, y + 4, {
        width: headers[i].width - 8,
        ellipsis: true,
        lineBreak: false
      });
      x += headers[i].width;
    }
    doc
      .strokeColor('#e2e8f0')
      .lineWidth(0.5)
      .moveTo(startX, y + rowHeight)
      .lineTo(startX + headers.reduce((s, h) => s + h.width, 0), y + rowHeight)
      .stroke();
    doc.y = y + rowHeight;
  }
}

export async function generateMasterReportPdf(bundle: PlanReportBundle): Promise<Buffer> {
  return collectPdf((doc) => {
    drawReportHeader(doc, bundle, 'MASTER SEATING ALLOCATION REPORT');
    drawSimpleTable(
      doc,
      [
        { label: 'Room', width: 70 },
        { label: 'Location', width: 115 },
        { label: 'Branch', width: 55 },
        { label: 'Year', width: 40 },
        { label: 'Subject', width: 65 },
        { label: 'Register Range', width: 135 },
        { label: 'Count', width: 43 }
      ],
      bundle.masterRows.map((r) => [
        r.roomName,
        `${r.building} F${r.floor}`,
        r.branchCode,
        `Y${r.yearOfStudy}`,
        r.subjectCode,
        r.registerRange,
        String(r.count)
      ])
    );
    doc.moveDown(0.8);
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#0f172a')
      .text(`Total Students Seated: ${bundle.allocations.length}`);
  });
}

export async function generateStudentWisePdf(bundle: PlanReportBundle): Promise<Buffer> {
  return collectPdf((doc) => {
    drawReportHeader(doc, bundle, 'STUDENT-WISE SEATING ALLOCATION');
    drawSimpleTable(
      doc,
      [
        { label: 'Reg. No', width: 80 },
        { label: 'Student Name', width: 125 },
        { label: 'Branch/Sec', width: 70 },
        { label: 'Subject', width: 60 },
        { label: 'Room', width: 65 },
        { label: 'Col', width: 35 },
        { label: 'Bench', width: 45 },
        { label: 'Seat', width: 43 }
      ],
      bundle.allocations.map((a) => [
        a.regNo,
        a.name,
        `${a.branchCode}-${a.sectionName} (Y${a.yearOfStudy})`,
        a.subjectCode,
        a.roomName,
        `C${a.columnNo}`,
        `B${a.benchNo}`,
        `S${a.seatNo}`
      ])
    );
  });
}

export async function generateAttendanceSheetsPdf(bundle: PlanReportBundle): Promise<Buffer> {
  return collectPdf((doc) => {
    const byRoom = new Map<string, ReportStudentAllocation[]>();
    for (const a of bundle.allocations) {
      const list = byRoom.get(a.roomId) ?? [];
      list.push(a);
      byRoom.set(a.roomId, list);
    }

    bundle.rooms.forEach((room, roomIdx) => {
      if (roomIdx > 0) doc.addPage();
      drawReportHeader(
        doc,
        bundle,
        `ATTENDANCE SHEET — ROOM ${room.name} (${room.building}, Floor ${room.floor})`
      );
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor('#334155')
        .text(`Invigilators: ${formatRoomInvigilatorsLabel(room)}`);
      doc.moveDown(0.5);

      const students = (byRoom.get(room.roomId) ?? []).sort((a, b) =>
        a.regNo.localeCompare(b.regNo)
      );

      drawSimpleTable(
        doc,
        [
          { label: 'S.No', width: 35 },
          { label: 'Reg. No', width: 85 },
          { label: 'Student Name', width: 145 },
          { label: 'Branch', width: 55 },
          { label: 'Sec', width: 40 },
          { label: 'Seat', width: 63 },
          { label: 'Signature', width: 100 }
        ],
        students.map((st, idx) => [
          String(idx + 1),
          st.regNo,
          st.name,
          st.branchCode,
          st.sectionName,
          `C${st.columnNo}-B${st.benchNo}-S${st.seatNo}`,
          ''
        ])
      );

      doc.moveDown(1.2);
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor('#0f172a')
        .text('Total Present: ________    Total Absent: ________    Invigilator Signature: ____________________');
    });
  });
}

function renderRoomBenchGridPage(
  doc: PDFKit.PDFDocument,
  bundle: PlanReportBundle,
  room: RoomSnapshotEntry,
  roomAllocs: ReportStudentAllocation[]
): void {
  drawReportHeader(
    doc,
    bundle,
    `CLASSROOM SEATING LAYOUT — ${room.name} (${room.building}, Floor ${room.floor})`
  );
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#334155')
    .text(`Invigilators: ${formatRoomInvigilatorsLabel(room)}`);
  doc.moveDown(0.25);

  const allocByBench = new Map<string, ReportStudentAllocation[]>();
  for (const a of roomAllocs) {
    const key = `${a.columnNo}:${a.benchNo}`;
    const list = allocByBench.get(key) ?? [];
    list.push(a);
    allocByBench.set(key, list);
  }

  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#475569')
    .text('BLACKBOARD / FRONT OF CLASSROOM', { align: 'center' });
  doc.moveDown(0.5);

  const usableWidth = doc.page.width - 72;
  const numCols = Math.max(1, room.benchesPerColumn.length);
  const colGap = 10;
  const colWidth = (usableWidth - colGap * (numCols - 1)) / numCols;
  const maxBenches = Math.max(1, ...room.benchesPerColumn);
  const topY = doc.y + 14;
  const availableH = doc.page.height - topY - 48;
  const cellH = Math.min(54, Math.max(28, availableH / maxBenches - 4));

  for (let c = 0; c < numCols; c++) {
    const colNo = c + 1;
    const x = 36 + c * (colWidth + colGap);
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#0f172a')
      .text(`Col ${colNo} (${room.benchesPerColumn[c]})`, x, topY - 14, {
        width: colWidth,
        align: 'center'
      });

    for (let b = 0; b < room.benchesPerColumn[c]; b++) {
      const benchNo = b + 1;
      const y = topY + b * (cellH + 4);
      const seated = (allocByBench.get(`${colNo}:${benchNo}`) ?? []).sort(
        (x1, x2) => x1.seatNo - x2.seatNo
      );

      doc
        .rect(x, y, colWidth, cellH)
        .fillAndStroke(seated.length > 0 ? '#ecfdf5' : '#fef2f2', '#94a3b8');

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor('#334155')
        .text(`B${benchNo}`, x + 4, y + 3, { width: colWidth - 8, lineBreak: false });

      if (seated.length > 0) {
        const regFontSize = colWidth < 115 ? 6.5 : 7.5;
        const lineStep = Math.max(8, Math.min(10, (cellH - 14) / Math.max(1, seated.length)));
        doc.font('Helvetica').fontSize(regFontSize).fillColor('#0f172a');
        seated.forEach((st, idx) => {
          doc.text(`${st.regNo} (${st.branchCode})`, x + 4, y + 12 + idx * lineStep, {
            width: colWidth - 8,
            ellipsis: false,
            lineBreak: true
          });
        });
      } else {
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor('#991b1b')
          .text('Empty', x + 4, y + 14, { width: colWidth - 8, lineBreak: false });
      }
    }
  }
}

export async function generateClassroomSeatingPdf(
  bundle: PlanReportBundle
): Promise<Buffer> {
  return collectPdf((doc) => {
    const byRoom = new Map<string, ReportStudentAllocation[]>();
    for (const a of bundle.allocations) {
      const list = byRoom.get(a.roomId) ?? [];
      list.push(a);
      byRoom.set(a.roomId, list);
    }

    bundle.rooms.forEach((room, idx) => {
      if (idx > 0) doc.addPage({ size: 'A4', layout: 'landscape', margin: 36 });
      renderRoomBenchGridPage(doc, bundle, room, byRoom.get(room.roomId) ?? []);
    });
  }, 'landscape');
}

export async function generateSeatingExcelWorkbook(
  bundle: PlanReportBundle
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SmartSeat';
  wb.created = new Date();

  // Sheet 1: Master Report
  const masterSheet = wb.addWorksheet('Master Report');
  masterSheet.columns = [
    { header: 'Room', key: 'roomName', width: 14 },
    { header: 'Building', key: 'building', width: 18 },
    { header: 'Floor', key: 'floor', width: 8 },
    { header: 'Branch', key: 'branchCode', width: 12 },
    { header: 'Year', key: 'yearOfStudy', width: 8 },
    { header: 'Subject', key: 'subjectCode', width: 14 },
    { header: 'Register Range', key: 'registerRange', width: 28 },
    { header: 'Count', key: 'count', width: 10 }
  ];
  masterSheet.getRow(1).font = { bold: true };
  for (const row of bundle.masterRows) {
    masterSheet.addRow(row);
  }

  // Sheet 2: Student-wise Allocation
  const studentSheet = wb.addWorksheet('Student-wise Allocation');
  studentSheet.columns = [
    { header: 'Register Number', key: 'regNo', width: 18 },
    { header: 'Student Name', key: 'name', width: 24 },
    { header: 'Branch', key: 'branchCode', width: 10 },
    { header: 'Section', key: 'sectionName', width: 10 },
    { header: 'Year', key: 'yearOfStudy', width: 8 },
    { header: 'Subject Code', key: 'subjectCode', width: 14 },
    { header: 'Room', key: 'roomName', width: 12 },
    { header: 'Building', key: 'building', width: 16 },
    { header: 'Floor', key: 'floor', width: 8 },
    { header: 'Column', key: 'columnNo', width: 10 },
    { header: 'Bench', key: 'benchNo', width: 10 },
    { header: 'Seat', key: 'seatNo', width: 10 }
  ];
  studentSheet.getRow(1).font = { bold: true };
  for (const a of bundle.allocations) {
    studentSheet.addRow(a);
  }

  // Sheet 3: Attendance Sheets (consolidated with Room column)
  const attSheet = wb.addWorksheet('Attendance Sheets');
  attSheet.columns = [
    { header: 'Room', key: 'roomName', width: 12 },
    { header: 'S.No', key: 'sno', width: 8 },
    { header: 'Register Number', key: 'regNo', width: 18 },
    { header: 'Student Name', key: 'name', width: 24 },
    { header: 'Branch', key: 'branchCode', width: 10 },
    { header: 'Section', key: 'sectionName', width: 10 },
    { header: 'Column-Bench-Seat', key: 'seat', width: 18 },
    { header: 'Signature', key: 'sig', width: 20 }
  ];
  attSheet.getRow(1).font = { bold: true };

  const byRoom = new Map<string, ReportStudentAllocation[]>();
  for (const a of bundle.allocations) {
    const list = byRoom.get(a.roomId) ?? [];
    list.push(a);
    byRoom.set(a.roomId, list);
  }
  for (const room of bundle.rooms) {
    const list = (byRoom.get(room.roomId) ?? []).sort((a, b) =>
      a.regNo.localeCompare(b.regNo)
    );
    list.forEach((st, idx) => {
      attSheet.addRow({
        roomName: room.name,
        sno: idx + 1,
        regNo: st.regNo,
        name: st.name,
        branchCode: st.branchCode,
        sectionName: st.sectionName,
        seat: `C${st.columnNo}-B${st.benchNo}-S${st.seatNo}`,
        sig: ''
      });
    });
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

export async function generateBulkReportsZip(bundle: PlanReportBundle): Promise<Buffer> {
  const [masterPdf, studentPdf, attendancePdf, excelBuf] = await Promise.all([
    generateMasterReportPdf(bundle),
    generateStudentWisePdf(bundle),
    generateAttendanceSheetsPdf(bundle),
    generateSeatingExcelWorkbook(bundle)
  ]);

  const entries: Array<{ name: string; data: Buffer }> = [
    { name: `master-report-v${bundle.version}.pdf`, data: masterPdf },
    { name: `student-wise-allocation-v${bundle.version}.pdf`, data: studentPdf },
    { name: `attendance-sheets-v${bundle.version}.pdf`, data: attendancePdf },
    { name: `smartseat-reports-v${bundle.version}.xlsx`, data: excelBuf }
  ];

  // Add individual print-ready room layout PDFs inside rooms/
  for (const room of bundle.rooms) {
    const singleRoomBundle: PlanReportBundle = {
      ...bundle,
      rooms: [room],
      allocations: bundle.allocations.filter((a) => a.roomId === room.roomId)
    };
    const roomPdf = await generateClassroomSeatingPdf(singleRoomBundle);
    const safeName = room.name.replace(/[^A-Za-z0-9_-]/g, '_');
    entries.push({
      name: `rooms/room-${safeName}-v${bundle.version}.pdf`,
      data: roomPdf
    });
  }

  return buildZipBuffer(entries);
}

export interface SeatSlipData {
  regNo: string;
  studentName: string;
  branchCode: string;
  sectionName: string;
  yearOfStudy: number;
  examName: string;
  examType: string;
  subjectCode: string;
  subjectName: string;
  date: string;
  session: string;
  startTime: string;
  endTime: string;
  building: string;
  floor: number;
  roomName: string;
  columnNo: number;
  benchNo: number;
  seatNo: number;
  planVersion: number;
  isUpdated: boolean;
}

export async function generateStudentSeatSlipPdf(slip: SeatSlipData): Promise<Buffer> {
  return collectPdf((doc) => {
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#0f172a').text('SMARTSEAT — EXAM SEAT SLIP', { align: 'center' });
    if (slip.isUpdated) {
      doc.moveDown(0.2);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#b45309').text(`UPDATED SEATING PLAN (Version ${slip.planVersion})`, { align: 'center' });
    }
    doc.moveDown(0.8);

    const boxTop = doc.y;
    doc.roundedRect(48, boxTop, doc.page.width - 96, 260, 8).stroke('#94a3b8');

    const rows: Array<[string, string]> = [
      ['Register Number', slip.regNo],
      ['Student Name', slip.studentName],
      ['Branch / Section / Year', `${slip.branchCode} — ${slip.sectionName} (Year ${slip.yearOfStudy})`],
      ['Examination', `${slip.examName} (${slip.examType})`],
      ['Subject', `${slip.subjectCode} — ${slip.subjectName}`],
      ['Date & Session', `${slip.date} · ${slip.session} (${slip.startTime} – ${slip.endTime})`],
      ['Building & Floor', `${slip.building}, Floor ${slip.floor}`],
      ['Classroom', slip.roomName],
      ['Seat Coordinates', `Column ${slip.columnNo}  |  Bench ${slip.benchNo}  |  Seat ${slip.seatNo}`]
    ];

    let y = boxTop + 18;
    for (const [label, value] of rows) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#475569').text(label, 68, y, { width: 165 });
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0f172a').text(value, 240, y, { width: 290 });
      y += 26;
    }

    doc.moveDown(3);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#64748b')
      .text(
        'Please report to the examination hall at least 15 minutes before the start time with your college ID card.',
        48,
        boxTop + 280,
        { align: 'center', width: doc.page.width - 96 }
      );
  });
}
