# SmartSeat Documentation

SmartSeat is an open-source exam seating planner for colleges.

## Structure

- `/backend` — Node.js 20, TypeScript, Fastify, Prisma ORM (PostgreSQL 16), Zod, JWT auth, Vitest.
- `/frontend` — React, Vite, TypeScript, Tailwind CSS, React Router, TanStack Query.
- `/docs` — Architecture notes and operational workflow guides (expanded in later phases).

## Phase 1 Baseline

- PostgreSQL 16 schema & migrations with strict foreign keys, indexes, unique constraints, and PostgreSQL `CHECK` constraints.
- Role-based JWT authentication (`ADMIN`, `EXAM_CELL`, `FACULTY`) plus public read-only student seat lookup endpoint space.
- Classroom bench & capacity calculation engine with comprehensive unit tests.
- Reproducible seed data: 1 academic year, 3 branches, 9 sections across 3 years, 300 students, 8 classrooms (unequal columns including 1 drawing hall), 10 faculty (including 3 HODs), 1 admin user, and 1 exam-cell user.
