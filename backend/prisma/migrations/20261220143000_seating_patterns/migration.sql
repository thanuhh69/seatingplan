-- Store selected anti-copy seating pattern metadata and post-generation conflict checker results on seating_plan
ALTER TABLE "seating_plan"
  ADD COLUMN IF NOT EXISTS "pattern_config_json" JSONB,
  ADD COLUMN IF NOT EXISTS "conflict_report_json" JSONB;
