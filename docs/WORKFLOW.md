# SmartSeat End-to-End Examination Workflow

This document outlines the complete operational flow across all four roles (`ADMIN`, `EXAM_CELL`, `FACULTY`, and public `STUDENT`).

```mermaid
flowchart TD
    A["1. Admin Setup<br/>Academic Year, Branches, Sections,<br/>CSV Students, Detentions, Classrooms, Faculty"] --> B["2. Exam Creation (Exam Cell)<br/>Mixed-Year Groups + Auto Subject Mode Detection"]
    B --> C["3. Eligibility & Room Selection<br/>Detained Excluded, Conflict Checks,<br/>Shortage Guard, Floor/Direction Priority"]
    C --> D["4. Transactional Generation<br/>Pure In-Memory Engine + 6-Rule Validator<br/>New DRAFT Plan Version + Room Snapshot"]
    D --> E["5. Visual Layout Review (Green/Red Grid)<br/>Search Roll No, Details Panel,<br/>Manual Assign/Remove/Replace/Block/Unblock"]
    E --> F{"All 6 Mandatory<br/>Validations Pass?"}
    F -- No --> E
    F -- Yes --> G["6. Approve (Locked) -> Publish<br/>Supersedes Older Version Cleanly"]
    G --> H["7. Reports & Bulk ZIP<br/>Master, Room PDF, Attendance,<br/>Student-wise, Excel (Faculty-Scoped)"]
    G --> I["8. Email Dispatch (SMTP / Console Demo)<br/>HOD: Branch PDF Only<br/>Invigilator: Room Details Only"]
    G --> J["9. Public Student Seat Lookup<br/>Reg No + DOB, Rate Limit/Lockout,<br/>Updated Badge, Seat Slip PDF"]
    A -. "Post-Publish Data Change<br/>(Detention / Student / Classroom)" .-> K["10. Post-Publish Detector<br/>Emails Exam Cell (Never Mutates Published Plan)"]
```

## Detailed Stages

### 1. Admin Setup (`ADMIN`)
- Create separate **Academic Years** (activating a new year never overwrites historical years).
- Configure **Branches** (`CSE`, `ECE`, `MECH`) and year-wise **Sections** (`C1`, `C2`, `C3`).
- Bulk-import **Students** via CSV with pre-commit preview and exact row-level error diagnostics.
- Maintain **Detention** history (`active = true` excludes students from seating; releasing records `toDate` and sets `active = false` while keeping full history).
- Configure **Classrooms** with independent per-column bench counts (e.g., `[6, 5, 7]`). `NORMAL` allows 2 or 3 students/bench; `DRAWING_HALL` strictly enforces 1 student/bench.
- Register **Faculty** (`HOD`, `INVIGILATOR`, `FACULTY`) and fine-grained report permissions (`branchOnly`, Master, Room PDF, Attendance, Student List).

### 2. Exam Creation & Room Allocation (`EXAM_CELL` / `ADMIN`)
- Combine one or more **Exam Groups** (`branch + year + sections + subjectCode + subjectName`), including mixed years.
- SmartSeat auto-detects `SAME_SUBJECT` (2/bench) vs `DIFFERENT_SUBJECTS` (up to 3 alternating groups/bench).
- Eligible and detained counts are displayed with exact register numbers; detained students are skipped with zero gaps while absent students remain seated normally.
- Room selection highlights physical vs effective capacity, same-date/session conflicts, unavailable rooms, and drawing hall limits. Generation remains disabled whenever effective capacity is short or conflicts exist.

### 3. Generation, Layout Editing & Publishing (`EXAM_CELL`)
- Seating runs purely in memory and writes allocations in a single bulk transaction alongside a permanent `room_snapshot_json`.
- Review the two-colour (**GREEN** = allocated, **RED** = not allocated / blocked) bench grid, inspect details, search roll numbers, and run manual actions (`assign`, `remove`, `replace`, `block`, `unblock`), each re-running the 6-rule validator inside a transaction.
- **Approve** with confirmation (blocked if any validation fails), then **Publish** with confirmation.
- Publishing a new version marks the prior published version `SUPERSEDED` without erasing history, preserves past room snapshots even if classrooms change later, triggers HOD/invigilator emails with clear replacement notices, and updates the public Student Seat Lookup with an **Updated** badge.

### 4. Post-Publish Safeguards
- Any subsequent detention change, new/updated student in a published exam's sections, or classroom reconfiguration triggers an automated email alert to `EXAM_CELL` listing affected published exams—published seating plans are **never** mutated silently.
