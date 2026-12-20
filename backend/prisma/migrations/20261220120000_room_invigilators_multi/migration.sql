-- Create InvigilatorSlotRole enum
DO $$ BEGIN
  CREATE TYPE "InvigilatorSlotRole" AS ENUM ('CHIEF_INVIGILATOR', 'INVIGILATOR');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Create exam_room_invigilator join table for multi-invigilator support per room
CREATE TABLE IF NOT EXISTS "exam_room_invigilator" (
  "id" TEXT NOT NULL,
  "exam_id" TEXT NOT NULL,
  "exam_room_id" TEXT NOT NULL,
  "faculty_id" TEXT NOT NULL,
  "slot_no" INTEGER NOT NULL,
  "role" "InvigilatorSlotRole" NOT NULL DEFAULT 'INVIGILATOR',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "exam_room_invigilator_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "exam_room_invigilator_slot_no_check" CHECK ("slot_no" >= 1 AND "slot_no" <= 10)
);

-- Foreign keys
ALTER TABLE "exam_room_invigilator"
  ADD CONSTRAINT "exam_room_invigilator_exam_id_fkey"
  FOREIGN KEY ("exam_id") REFERENCES "exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "exam_room_invigilator"
  ADD CONSTRAINT "exam_room_invigilator_exam_room_id_fkey"
  FOREIGN KEY ("exam_room_id") REFERENCES "exam_room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "exam_room_invigilator"
  ADD CONSTRAINT "exam_room_invigilator_faculty_id_fkey"
  FOREIGN KEY ("faculty_id") REFERENCES "faculty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Unique constraints: one faculty member per exam, and one faculty per slot in a room
CREATE UNIQUE INDEX IF NOT EXISTS "exam_room_invigilator_exam_id_faculty_id_key"
  ON "exam_room_invigilator"("exam_id", "faculty_id");

CREATE UNIQUE INDEX IF NOT EXISTS "exam_room_invigilator_exam_room_id_slot_no_key"
  ON "exam_room_invigilator"("exam_room_id", "slot_no");

CREATE INDEX IF NOT EXISTS "exam_room_invigilator_exam_id_idx"
  ON "exam_room_invigilator"("exam_id");

CREATE INDEX IF NOT EXISTS "exam_room_invigilator_exam_room_id_idx"
  ON "exam_room_invigilator"("exam_room_id");

CREATE INDEX IF NOT EXISTS "exam_room_invigilator_faculty_id_idx"
  ON "exam_room_invigilator"("faculty_id");

-- Migrate existing single-invigilator data from exam_room.invigilator_id into slot 1 (CHIEF_INVIGILATOR)
INSERT INTO "exam_room_invigilator" ("id", "exam_id", "exam_room_id", "faculty_id", "slot_no", "role")
SELECT
  'migr_' || er."id",
  er."exam_id",
  er."id",
  er."invigilator_id",
  1,
  'CHIEF_INVIGILATOR'::"InvigilatorSlotRole"
FROM "exam_room" er
WHERE er."invigilator_id" IS NOT NULL
ON CONFLICT ("exam_id", "faculty_id") DO NOTHING;
