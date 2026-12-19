-- AlterEnum
ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'SKIPPED';

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'WHATSAPP');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- AlterTable faculty
ALTER TABLE "faculty"
  ADD COLUMN IF NOT EXISTS "employee_id" TEXT,
  ADD COLUMN IF NOT EXISTS "department" TEXT,
  ADD COLUMN IF NOT EXISTS "designation" TEXT,
  ADD COLUMN IF NOT EXISTS "phone" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "faculty_employee_id_key" ON "faculty"("employee_id");
CREATE INDEX IF NOT EXISTS "faculty_department_idx" ON "faculty"("department");

-- AlterTable notification_log
ALTER TABLE "notification_log"
  ADD COLUMN IF NOT EXISTS "faculty_id" TEXT,
  ADD COLUMN IF NOT EXISTS "channel" "NotificationChannel" NOT NULL DEFAULT 'EMAIL',
  ADD COLUMN IF NOT EXISTS "recipient_phone" TEXT,
  ADD COLUMN IF NOT EXISTS "message_body" TEXT;

CREATE INDEX IF NOT EXISTS "notification_log_faculty_id_idx" ON "notification_log"("faculty_id");
CREATE INDEX IF NOT EXISTS "notification_log_channel_idx" ON "notification_log"("channel");

DO $$ BEGIN
  ALTER TABLE "notification_log"
    ADD CONSTRAINT "notification_log_faculty_id_fkey"
    FOREIGN KEY ("faculty_id") REFERENCES "faculty"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Clear any pre-existing duplicate invigilator assignments within the same exam (keep lowest priority_order)
UPDATE "exam_room" er
SET "invigilator_id" = NULL
WHERE er."invigilator_id" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "exam_room" er2
    WHERE er2."exam_id" = er."exam_id"
      AND er2."invigilator_id" = er."invigilator_id"
      AND (er2."priority_order" < er."priority_order" OR (er2."priority_order" = er."priority_order" AND er2."id" < er."id"))
  );

-- Enforce one invigilator = one room per exam at the DB level
CREATE UNIQUE INDEX IF NOT EXISTS "exam_room_exam_id_invigilator_id_unique"
  ON "exam_room"("exam_id", "invigilator_id")
  WHERE "invigilator_id" IS NOT NULL;
