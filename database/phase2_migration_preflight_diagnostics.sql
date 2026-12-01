-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: PREFLIGHT DIAGNOSTICS & BASELINE AUDIT
-- ============================================================================
-- File: database/phase2_migration_preflight_diagnostics.sql
-- Scope: Read-Only Verification Script Prior to Executing Phase 2 Migration
-- Execution: Run prior to running database/phase2_academic_cycle_lifecycle.sql
-- Zero Mutating Queries: This script contains SELECT queries only.
-- ============================================================================

-- 1. Database Environment and Engine Verification
SELECT
    DATABASE() AS current_database,
    VERSION() AS mysql_version,
    @@sql_mode AS active_sql_mode,
    @@character_set_database AS charset,
    @@collation_database AS collation;

-- 2. Verify Presence of Phase 1 Prerequisite Tables
SELECT
    table_name,
    table_rows,
    create_time,
    engine
FROM INFORMATION_SCHEMA.TABLES
WHERE table_schema = DATABASE()
  AND table_name IN ('academic_years', 'assessment_cycles', 'marks_sessions', 'classes', 'subjects')
ORDER BY table_name;

-- 3. Verify Foreign Keys and Columns in marks_sessions (Phase 1 Baseline)
SELECT
    column_name,
    column_type,
    is_nullable,
    column_default
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'marks_sessions'
  AND column_name IN ('academic_year_id', 'assessment_cycle_id', 'is_archived', 'session_identity_guard')
ORDER BY ordinal_position;

-- 4. Audit Existing Assessment Cycles Status and Parity Conflicts
-- Note: Phase 2 requires that at most 1 cycle per semester parity is currently ACTIVE.
SELECT
    c.id,
    c.academic_year_id,
    ay.code AS academic_year_code,
    c.name,
    c.cycle_type,
    c.status,
    c.marks_entry_deadline
FROM assessment_cycles c
LEFT JOIN academic_years ay ON c.academic_year_id = ay.id
ORDER BY c.academic_year_id, c.cycle_type;

-- 5. Detect Any Parity Conflicts in Existing Active Cycles
SELECT
    c.academic_year_id,
    IF(c.cycle_type LIKE 'ODD_%', 'ODD', 'EVEN') AS semester_parity,
    COUNT(*) AS active_cycle_count,
    GROUP_CONCAT(c.name SEPARATOR ', ') AS active_cycles
FROM assessment_cycles c
WHERE c.status = 'ACTIVE'
GROUP BY c.academic_year_id, IF(c.cycle_type LIKE 'ODD_%', 'ODD', 'EVEN')
HAVING COUNT(*) > 1;

-- 6. Check for Pre-Existing Phase 2 Artifacts & Schema Compatibility (Idempotency Check)
SELECT
    'assessment_cycles.reopening_starts_at' AS artifact_name,
    CASE 
        WHEN COUNT(*) = 0 THEN 'PENDING_MIGRATION'
        WHEN SUM(CASE WHEN column_type = 'datetime(3)' AND is_nullable = 'YES' THEN 1 ELSE 0 END) = 1 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'INCOMPATIBLE_TYPE_OR_NULLABILITY'
    END AS status
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name = 'reopening_starts_at'
UNION ALL
SELECT
    'assessment_cycles.reopening_expires_at' AS artifact_name,
    CASE 
        WHEN COUNT(*) = 0 THEN 'PENDING_MIGRATION'
        WHEN SUM(CASE WHEN column_type = 'datetime(3)' AND is_nullable = 'YES' THEN 1 ELSE 0 END) = 1 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'INCOMPATIBLE_TYPE_OR_NULLABILITY'
    END AS status
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name = 'reopening_expires_at'
UNION ALL
SELECT
    'cycle_reopening_events (table)' AS artifact_name,
    IF(COUNT(*) > 0, 'ALREADY_EXISTS', 'PENDING_MIGRATION') AS status
FROM INFORMATION_SCHEMA.TABLES
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
UNION ALL
SELECT
    'cycle_reopening_events.starts_at' AS artifact_name,
    CASE 
        WHEN (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE table_schema = DATABASE() AND table_name = 'cycle_reopening_events') = 0 THEN 'PENDING_TABLE_CREATION'
        WHEN COUNT(*) = 0 THEN 'MISSING_COLUMN_NEEDS_UPGRADE'
        WHEN SUM(CASE WHEN column_type = 'datetime(3)' AND is_nullable = 'NO' THEN 1 ELSE 0 END) = 1 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'INCOMPATIBLE_TYPE_OR_NULLABILITY'
    END AS status
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND column_name = 'starts_at'
UNION ALL
SELECT
    'cycle_reopening_events.expires_at' AS artifact_name,
    CASE 
        WHEN (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE table_schema = DATABASE() AND table_name = 'cycle_reopening_events') = 0 THEN 'PENDING_TABLE_CREATION'
        WHEN COUNT(*) = 0 THEN 'MISSING_COLUMN_NEEDS_UPGRADE'
        WHEN SUM(CASE WHEN column_type = 'datetime(3)' AND is_nullable = 'NO' THEN 1 ELSE 0 END) = 1 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'INCOMPATIBLE_TYPE_OR_NULLABILITY'
    END AS status
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND column_name = 'expires_at'
UNION ALL
SELECT
    'cycle_reopening_events.idx_reopening_window (index)' AS artifact_name,
    CASE 
        WHEN (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE table_schema = DATABASE() AND table_name = 'cycle_reopening_events') = 0 THEN 'PENDING_TABLE_CREATION'
        WHEN COUNT(*) > 0 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'MISSING_INDEX_NEEDS_UPGRADE'
    END AS status
FROM INFORMATION_SCHEMA.STATISTICS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND index_name = 'idx_reopening_window'
UNION ALL
SELECT
    'cycle_reopening_events.idx_reopening_cycle_time (index)' AS artifact_name,
    CASE 
        WHEN (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE table_schema = DATABASE() AND table_name = 'cycle_reopening_events') = 0 THEN 'PENDING_TABLE_CREATION'
        WHEN COUNT(*) > 0 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'MISSING_INDEX_NEEDS_UPGRADE'
    END AS status
FROM INFORMATION_SCHEMA.STATISTICS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND index_name = 'idx_reopening_cycle_time'
UNION ALL
SELECT
    'cycle_reopening_events.fk_reopen_cycle (foreign key)' AS artifact_name,
    CASE 
        WHEN (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE table_schema = DATABASE() AND table_name = 'cycle_reopening_events') = 0 THEN 'PENDING_TABLE_CREATION'
        WHEN COUNT(*) > 0 THEN 'ALREADY_EXISTS_COMPATIBLE'
        ELSE 'MISSING_FK_NEEDS_UPGRADE'
    END AS status
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND constraint_name = 'fk_reopen_cycle'
UNION ALL
SELECT
    'trg_reopen_prevent_update (trigger)' AS artifact_name,
    IF(COUNT(*) > 0, 'ALREADY_EXISTS', 'PENDING_MIGRATION') AS status
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE trigger_schema = DATABASE()
  AND trigger_name = 'trg_reopen_prevent_update'
UNION ALL
SELECT
    'trg_reopen_prevent_delete (trigger)' AS artifact_name,
    IF(COUNT(*) > 0, 'ALREADY_EXISTS', 'PENDING_MIGRATION') AS status
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE trigger_schema = DATABASE()
  AND trigger_name = 'trg_reopen_prevent_delete';

-- 7. Audit Legacy / Unmapped Marks Sessions Requiring Quarantine
SELECT
    COUNT(*) AS total_sessions,
    SUM(CASE WHEN assessment_cycle_id IS NULL THEN 1 ELSE 0 END) AS unmapped_sessions_quarantined,
    SUM(CASE WHEN assessment_cycle_id IS NOT NULL THEN 1 ELSE 0 END) AS mapped_sessions_protected
FROM marks_sessions;

-- ============================================================================
-- END OF PREFLIGHT DIAGNOSTICS
-- ============================================================================

