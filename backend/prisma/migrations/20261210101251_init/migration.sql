-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'EXAM_CELL', 'FACULTY');

-- CreateEnum
CREATE TYPE "FacultyRole" AS ENUM ('HOD', 'INVIGILATOR', 'FACULTY');

-- CreateEnum
CREATE TYPE "ClassroomType" AS ENUM ('NORMAL', 'DRAWING_HALL');

-- CreateEnum
CREATE TYPE "ExamType" AS ENUM ('MID1', 'MID2', 'SEMESTER', 'SUPPLEMENTARY', 'OTHER');

-- CreateEnum
CREATE TYPE "ExamSession" AS ENUM ('FN', 'AN');

-- CreateEnum
CREATE TYPE "SubjectMode" AS ENUM ('SAME_SUBJECT', 'DIFFERENT_SUBJECTS');

-- CreateEnum
CREATE TYPE "PlanStatus" AS ENUM ('DRAFT', 'APPROVED', 'PUBLISHED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'RETRIED');

-- CreateTable
CREATE TABLE "academic_year" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_year_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch" (
    "id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "section" (
    "id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "year_of_study" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "section_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student" (
    "id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "reg_no" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "section_id" TEXT NOT NULL,
    "year_of_study" INTEGER NOT NULL,
    "dob" DATE NOT NULL,
    "email" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "detention" (
    "id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE,
    "reason" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "detention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classroom" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "building" TEXT NOT NULL,
    "floor" INTEGER NOT NULL,
    "type" "ClassroomType" NOT NULL DEFAULT 'NORMAL',
    "num_columns" INTEGER NOT NULL,
    "benches_per_column" INTEGER[],
    "students_per_bench" INTEGER NOT NULL,
    "total_benches" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "classroom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faculty" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "FacultyRole" NOT NULL DEFAULT 'FACULTY',
    "branch_id" TEXT,
    "user_id" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "faculty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faculty_report_permission" (
    "id" TEXT NOT NULL,
    "faculty_id" TEXT NOT NULL,
    "can_view_master" BOOLEAN NOT NULL DEFAULT false,
    "can_view_room_pdf" BOOLEAN NOT NULL DEFAULT true,
    "can_view_attendance" BOOLEAN NOT NULL DEFAULT false,
    "can_view_student_list" BOOLEAN NOT NULL DEFAULT false,
    "branch_only" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "faculty_report_permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam" (
    "id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ExamType" NOT NULL,
    "date" DATE NOT NULL,
    "session" "ExamSession" NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "subject_mode" "SubjectMode" NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_group" (
    "id" TEXT NOT NULL,
    "exam_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "year_of_study" INTEGER NOT NULL,
    "subject_code" TEXT NOT NULL,
    "subject_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_group_section" (
    "exam_group_id" TEXT NOT NULL,
    "section_id" TEXT NOT NULL,

    CONSTRAINT "exam_group_section_pkey" PRIMARY KEY ("exam_group_id","section_id")
);

-- CreateTable
CREATE TABLE "exam_room" (
    "id" TEXT NOT NULL,
    "exam_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "priority_order" INTEGER NOT NULL,
    "invigilator_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seating_plan" (
    "id" TEXT NOT NULL,
    "exam_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "PlanStatus" NOT NULL DEFAULT 'DRAFT',
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "published_by_id" TEXT,
    "published_at" TIMESTAMP(3),
    "priority_json" JSONB NOT NULL,
    "room_snapshot_json" JSONB NOT NULL,
    "validation_json" JSONB,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seating_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allocation" (
    "id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "exam_group_id" TEXT,
    "column_no" INTEGER NOT NULL,
    "bench_no" INTEGER NOT NULL,
    "seat_no" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bench_block" (
    "id" TEXT NOT NULL,
    "plan_id" TEXT,
    "room_id" TEXT NOT NULL,
    "column_no" INTEGER NOT NULL,
    "bench_no" INTEGER NOT NULL,
    "reason" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bench_block_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_log" (
    "id" TEXT NOT NULL,
    "exam_id" TEXT,
    "plan_id" TEXT,
    "recipient_email" TEXT NOT NULL,
    "recipient_role" TEXT NOT NULL,
    "notification_type" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "actor_role" TEXT,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "before_summary" JSONB,
    "after_summary" JSONB,
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academic_year_name_key" ON "academic_year"("name");

-- CreateIndex
CREATE INDEX "academic_year_is_active_idx" ON "academic_year"("is_active");

-- CreateIndex
CREATE INDEX "branch_academic_year_id_idx" ON "branch"("academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_academic_year_id_code_key" ON "branch"("academic_year_id", "code");

-- CreateIndex
CREATE INDEX "section_branch_id_idx" ON "section"("branch_id");

-- CreateIndex
CREATE INDEX "section_branch_id_year_of_study_idx" ON "section"("branch_id", "year_of_study");

-- CreateIndex
CREATE UNIQUE INDEX "section_branch_id_year_of_study_name_key" ON "section"("branch_id", "year_of_study", "name");

-- CreateIndex
CREATE INDEX "student_academic_year_id_idx" ON "student"("academic_year_id");

-- CreateIndex
CREATE INDEX "student_reg_no_idx" ON "student"("reg_no");

-- CreateIndex
CREATE INDEX "student_branch_id_idx" ON "student"("branch_id");

-- CreateIndex
CREATE INDEX "student_section_id_idx" ON "student"("section_id");

-- CreateIndex
CREATE INDEX "student_academic_year_id_branch_id_year_of_study_section_id_idx" ON "student"("academic_year_id", "branch_id", "year_of_study", "section_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_academic_year_id_reg_no_key" ON "student"("academic_year_id", "reg_no");

-- CreateIndex
CREATE INDEX "detention_student_id_idx" ON "detention"("student_id");

-- CreateIndex
CREATE INDEX "detention_student_id_active_idx" ON "detention"("student_id", "active");

-- CreateIndex
CREATE INDEX "detention_active_idx" ON "detention"("active");

-- CreateIndex
CREATE INDEX "detention_created_by_id_idx" ON "detention"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "classroom_name_key" ON "classroom"("name");

-- CreateIndex
CREATE INDEX "classroom_building_floor_idx" ON "classroom"("building", "floor");

-- CreateIndex
CREATE INDEX "classroom_type_idx" ON "classroom"("type");

-- CreateIndex
CREATE INDEX "classroom_is_available_idx" ON "classroom"("is_available");

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE INDEX "user_role_idx" ON "user"("role");

-- CreateIndex
CREATE UNIQUE INDEX "faculty_email_key" ON "faculty"("email");

-- CreateIndex
CREATE UNIQUE INDEX "faculty_user_id_key" ON "faculty"("user_id");

-- CreateIndex
CREATE INDEX "faculty_branch_id_idx" ON "faculty"("branch_id");

-- CreateIndex
CREATE INDEX "faculty_role_idx" ON "faculty"("role");

-- CreateIndex
CREATE INDEX "faculty_user_id_idx" ON "faculty"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "faculty_report_permission_faculty_id_key" ON "faculty_report_permission"("faculty_id");

-- CreateIndex
CREATE INDEX "faculty_report_permission_faculty_id_idx" ON "faculty_report_permission"("faculty_id");

-- CreateIndex
CREATE INDEX "exam_academic_year_id_idx" ON "exam"("academic_year_id");

-- CreateIndex
CREATE INDEX "exam_date_session_idx" ON "exam"("date", "session");

-- CreateIndex
CREATE INDEX "exam_created_by_id_idx" ON "exam"("created_by_id");

-- CreateIndex
CREATE INDEX "exam_group_exam_id_idx" ON "exam_group"("exam_id");

-- CreateIndex
CREATE INDEX "exam_group_branch_id_idx" ON "exam_group"("branch_id");

-- CreateIndex
CREATE INDEX "exam_group_subject_code_idx" ON "exam_group"("subject_code");

-- CreateIndex
CREATE INDEX "exam_group_section_exam_group_id_idx" ON "exam_group_section"("exam_group_id");

-- CreateIndex
CREATE INDEX "exam_group_section_section_id_idx" ON "exam_group_section"("section_id");

-- CreateIndex
CREATE INDEX "exam_room_exam_id_idx" ON "exam_room"("exam_id");

-- CreateIndex
CREATE INDEX "exam_room_room_id_idx" ON "exam_room"("room_id");

-- CreateIndex
CREATE INDEX "exam_room_invigilator_id_idx" ON "exam_room"("invigilator_id");

-- CreateIndex
CREATE INDEX "exam_room_exam_id_priority_order_idx" ON "exam_room"("exam_id", "priority_order");

-- CreateIndex
CREATE UNIQUE INDEX "exam_room_exam_id_room_id_key" ON "exam_room"("exam_id", "room_id");

-- CreateIndex
CREATE INDEX "seating_plan_exam_id_idx" ON "seating_plan"("exam_id");

-- CreateIndex
CREATE INDEX "seating_plan_exam_id_status_idx" ON "seating_plan"("exam_id", "status");

-- CreateIndex
CREATE INDEX "seating_plan_approved_by_id_idx" ON "seating_plan"("approved_by_id");

-- CreateIndex
CREATE INDEX "seating_plan_published_by_id_idx" ON "seating_plan"("published_by_id");

-- CreateIndex
CREATE INDEX "seating_plan_created_by_id_idx" ON "seating_plan"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "seating_plan_exam_id_version_key" ON "seating_plan"("exam_id", "version");

-- CreateIndex
CREATE INDEX "allocation_plan_id_idx" ON "allocation"("plan_id");

-- CreateIndex
CREATE INDEX "allocation_student_id_idx" ON "allocation"("student_id");

-- CreateIndex
CREATE INDEX "allocation_room_id_idx" ON "allocation"("room_id");

-- CreateIndex
CREATE INDEX "allocation_plan_id_room_id_idx" ON "allocation"("plan_id", "room_id");

-- CreateIndex
CREATE INDEX "allocation_exam_group_id_idx" ON "allocation"("exam_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "allocation_plan_id_student_id_key" ON "allocation"("plan_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "allocation_plan_id_room_id_column_no_bench_no_seat_no_key" ON "allocation"("plan_id", "room_id", "column_no", "bench_no", "seat_no");

-- CreateIndex
CREATE INDEX "bench_block_plan_id_idx" ON "bench_block"("plan_id");

-- CreateIndex
CREATE INDEX "bench_block_room_id_idx" ON "bench_block"("room_id");

-- CreateIndex
CREATE INDEX "bench_block_plan_id_room_id_idx" ON "bench_block"("plan_id", "room_id");

-- CreateIndex
CREATE INDEX "bench_block_created_by_id_idx" ON "bench_block"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "bench_block_plan_id_room_id_column_no_bench_no_key" ON "bench_block"("plan_id", "room_id", "column_no", "bench_no");

-- CreateIndex
CREATE INDEX "notification_log_exam_id_idx" ON "notification_log"("exam_id");

-- CreateIndex
CREATE INDEX "notification_log_plan_id_idx" ON "notification_log"("plan_id");

-- CreateIndex
CREATE INDEX "notification_log_status_idx" ON "notification_log"("status");

-- CreateIndex
CREATE INDEX "notification_log_recipient_email_idx" ON "notification_log"("recipient_email");

-- CreateIndex
CREATE INDEX "audit_log_actor_user_id_idx" ON "audit_log"("actor_user_id");

-- CreateIndex
CREATE INDEX "audit_log_action_idx" ON "audit_log"("action");

-- CreateIndex
CREATE INDEX "audit_log_entity_type_entity_id_idx" ON "audit_log"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "audit_log"("created_at");

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_year"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "section" ADD CONSTRAINT "section_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student" ADD CONSTRAINT "student_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_year"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student" ADD CONSTRAINT "student_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student" ADD CONSTRAINT "student_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "detention" ADD CONSTRAINT "detention_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "detention" ADD CONSTRAINT "detention_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "faculty" ADD CONSTRAINT "faculty_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "faculty" ADD CONSTRAINT "faculty_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "faculty_report_permission" ADD CONSTRAINT "faculty_report_permission_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "faculty"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam" ADD CONSTRAINT "exam_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_year"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam" ADD CONSTRAINT "exam_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_group" ADD CONSTRAINT "exam_group_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_group" ADD CONSTRAINT "exam_group_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_group_section" ADD CONSTRAINT "exam_group_section_exam_group_id_fkey" FOREIGN KEY ("exam_group_id") REFERENCES "exam_group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_group_section" ADD CONSTRAINT "exam_group_section_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_room" ADD CONSTRAINT "exam_room_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_room" ADD CONSTRAINT "exam_room_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "classroom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_room" ADD CONSTRAINT "exam_room_invigilator_id_fkey" FOREIGN KEY ("invigilator_id") REFERENCES "faculty"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seating_plan" ADD CONSTRAINT "seating_plan_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seating_plan" ADD CONSTRAINT "seating_plan_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seating_plan" ADD CONSTRAINT "seating_plan_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seating_plan" ADD CONSTRAINT "seating_plan_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocation" ADD CONSTRAINT "allocation_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocation" ADD CONSTRAINT "allocation_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocation" ADD CONSTRAINT "allocation_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "classroom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocation" ADD CONSTRAINT "allocation_exam_group_id_fkey" FOREIGN KEY ("exam_group_id") REFERENCES "exam_group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bench_block" ADD CONSTRAINT "bench_block_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bench_block" ADD CONSTRAINT "bench_block_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "classroom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bench_block" ADD CONSTRAINT "bench_block_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "seating_plan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Domain CHECK constraints for positive counts and seating invariants
ALTER TABLE "academic_year"
  ADD CONSTRAINT "academic_year_date_order_chk" CHECK ("end_date" > "start_date");

ALTER TABLE "section"
  ADD CONSTRAINT "section_year_of_study_chk" CHECK ("year_of_study" BETWEEN 1 AND 6);

ALTER TABLE "student"
  ADD CONSTRAINT "student_year_of_study_chk" CHECK ("year_of_study" BETWEEN 1 AND 6);

ALTER TABLE "classroom"
  ADD CONSTRAINT "classroom_num_columns_positive_chk" CHECK ("num_columns" > 0),
  ADD CONSTRAINT "classroom_total_benches_positive_chk" CHECK ("total_benches" > 0),
  ADD CONSTRAINT "classroom_capacity_positive_chk" CHECK ("capacity" > 0),
  ADD CONSTRAINT "classroom_students_per_bench_chk" CHECK ("students_per_bench" IN (1, 2, 3)),
  ADD CONSTRAINT "classroom_drawing_hall_single_seat_chk" CHECK ("type" <> 'DRAWING_HALL' OR "students_per_bench" = 1),
  ADD CONSTRAINT "classroom_normal_bench_seats_chk" CHECK ("type" <> 'NORMAL' OR "students_per_bench" IN (2, 3)),
  ADD CONSTRAINT "classroom_benches_array_len_chk" CHECK (array_length("benches_per_column", 1) = "num_columns");

ALTER TABLE "exam_group"
  ADD CONSTRAINT "exam_group_year_of_study_chk" CHECK ("year_of_study" BETWEEN 1 AND 6);

ALTER TABLE "exam_room"
  ADD CONSTRAINT "exam_room_priority_order_positive_chk" CHECK ("priority_order" > 0);

ALTER TABLE "seating_plan"
  ADD CONSTRAINT "seating_plan_version_positive_chk" CHECK ("version" > 0);

ALTER TABLE "allocation"
  ADD CONSTRAINT "allocation_column_no_positive_chk" CHECK ("column_no" > 0),
  ADD CONSTRAINT "allocation_bench_no_positive_chk" CHECK ("bench_no" > 0),
  ADD CONSTRAINT "allocation_seat_no_positive_chk" CHECK ("seat_no" > 0);

ALTER TABLE "bench_block"
  ADD CONSTRAINT "bench_block_column_no_positive_chk" CHECK ("column_no" > 0),
  ADD CONSTRAINT "bench_block_bench_no_positive_chk" CHECK ("bench_no" > 0);

ALTER TABLE "notification_log"
  ADD CONSTRAINT "notification_log_retry_count_nonneg_chk" CHECK ("retry_count" >= 0);
