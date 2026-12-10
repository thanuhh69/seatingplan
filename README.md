# SmartSeat

**Open-source exam seating planner built for real college Examination Cells.**

SmartSeat replaces fragile spreadsheets with a deterministic, fast, auditable seating planner supporting mixed-year exams, unequal bench columns, drawing halls, detention history, two-colour visual layout editing, versioned snapshots, print-ready PDF/Excel/ZIP reports, scoped HOD & invigilator emails, and a mobile-friendly public student seat lookup.

---

## Key Capabilities

- **Academic Year Isolation**: Separate academic years, branches, and sections—old years are never overwritten.
- **Unequal Classroom Columns & Drawing Halls**: Configure every bench column independently (e.g., `[6, 5, 7]` = 18 benches). Drawing halls always enforce `1 student/bench`.
- **Mixed-Year Subject Detection**: Automatically detects `SAME_SUBJECT` (2/bench) vs `DIFFERENT_SUBJECTS` (up to 3 alternating groups/bench, gracefully taking fewer students when fewer groups remain).
- **Mandatory 6-Rule Validator**: Runs after generation and after every manual edit (exact once-per-student, zero detained students, capacity bounds, blocked benches empty, zero same-slot room conflicts, subject pattern compliance).
- **Two-Colour Visual Layout Grid**: Strictly **GREEN** (allocated) and **RED** (not allocated / blocked), with roll-number search, details panel, and transactional `Assign`, `Remove`, `Replace`, `Block`, and `Unblock` actions.
- **Immutable Publishing & Snapshots**: Approval + Publishing locks versions, stores classroom layout snapshots, supersedes older versions cleanly, and logs every action to an audit log.
- **Print-Ready Reports & Bulk ZIP**: Master report, Classroom seating PDF, Attendance sheets, Student-wise allocation, multi-sheet Excel (`.xlsx`), and Bulk ZIP archive—with per-faculty branch-only permission guards.
- **Email-Only Notifications**: Branch-scoped PDF to HODs, room-only duty details (no student lists) to invigilators, console demo mode when SMTP is unconfigured, delivery logs, and retry actions.
- **Public Student Seat Lookup**: Register Number + Date of Birth verification, rate limiting + lockout, DOB-free audit logging, "Updated" badge for revised versions, neutral no-seat message, and Seat Slip PDF.
- **Post-Publish Change Detection**: Automatically detects detention, student, or classroom edits affecting published exams and emails the Examination Cell without altering published plans.

---

## Screenshots

| Admin Classroom & CSV Setup | Visual Green/Red Seating Layout |
| --- | --- |
| ![Admin Setup Placeholder](docs/screenshots/admin-setup.png) | ![Layout Grid Placeholder](docs/screenshots/seating-layout.png) |

| Exam Room Conflicts & Priority | Mobile Student Seat Lookup |
| --- | --- |
| ![Exam Conflicts Placeholder](docs/screenshots/exam-rooms.png) | ![Student Lookup Placeholder](docs/screenshots/student-lookup.png) |

---

## 3-Command Local Setup

### Prerequisites
- Docker & Docker Compose (for PostgreSQL 16)
- Node.js 20+

### First-Time Configuration
```bash
cp .env.example .env
# Edit .env to set POSTGRES_PASSWORD, DATABASE_URL, and JWT_SECRET
cd backend && npm install && npm run prisma:deploy && npm run seed && cd ..
cd frontend && npm install && cd ..
```

### Start Everything (3 commands)
```bash
# 1. Start PostgreSQL 16 (named volume: smartseat_pgdata)
docker compose up -d

# 2. Start Backend API (http://localhost:4000)
cd backend && npm run dev

# 3. Start Frontend UI (http://localhost:5173)
cd frontend && npm run dev
```

### Seeded Demo Accounts (default password: `SmartSeat@123`)
| Role | Email | Capabilities |
| --- | --- | --- |
| `ADMIN` | `admin@smartseat.edu` | Setup, CSV import, classrooms, detentions, faculty, demo reset |
| `EXAM_CELL` | `examcell@smartseat.edu` | Create exams, rooms, generate, edit layout, approve, publish, reports |
| `FACULTY` (HOD CSE) | `hod.cse@smartseat.edu` | View branch-scoped CSE reports only |
| `FACULTY` (Invigilator) | `anjali.cse@smartseat.edu` | View permitted classroom PDFs only |
| `STUDENT` | No account (`/student-lookup`) | Register Number + DOB lookup (e.g. `24CSE001` / `2006-01-01`) |

---

## CSV Import Format (Students)

SmartSeat accepts `.csv` files (or pasted CSV text) with preview and row-level error reporting before bulk insertion.

**Required headers**: `reg_no`, `name`, `branch`, `section`, `year_of_study`, `dob` (`YYYY-MM-DD`)  
**Optional header**: `email`

```csv
reg_no,name,branch,section,year_of_study,dob,email
24CSE201,Ananya Verma,CSE,C1,2,2006-05-14,ananya.verma@student.smartseat.edu
24CSE202,Rohan Kulkarni,CSE,C2,2,2006-08-21,
23ECE205,Divya Nair,ECE,E1,3,2005-11-03,divya.nair@student.smartseat.edu
```

Notes:
- Branches and sections must already exist in the selected academic year.
- Duplicate register numbers (within the CSV or already in the academic year) are flagged by row number.
- Valid rows are written in a single bulk `createMany` transaction.

---

## Architecture & Workflow Docs

- See [docs/WORKFLOW.md](docs/WORKFLOW.md) for the complete end-to-end operational workflow and state transitions.
- Run the backend test suite (including the 1,000-student / 25-room `< 3s` performance benchmark):
  ```bash
  cd backend && npm test
  ```

## Explicitly Out of Scope
SmartSeat intentionally excludes AI assistants, facial recognition / face scans, question paper sets, multi-college tenancy, and non-email messaging channels (WhatsApp/Telegram/SMS).

## License
MIT — see [LICENSE](LICENSE).
