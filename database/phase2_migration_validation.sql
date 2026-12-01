-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: POST-MIGRATION VALIDATION
-- ============================================================================
-- File: database/phase2_migration_validation.sql
-- Scope: Read-Only Post-Migration Verification Script
-- Execution: Run immediately after running database/phase2_academic_cycle_lifecycle.sql
-- Zero Mutating Queries: This script contains SELECT queries only.
-- ============================================================================

-- 1. Verify assessment_cycles.reopening_starts_at and reopening_expires_at Columns Specification
SELECT
    table_name,
    column_name,
    column_type,
    is_nullable,
    column_comment
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name IN ('reopening_starts_at', 'reopening_expires_at');

-- 2. Verify assessment_cycles.status ENUM Values
SELECT
    table_name,
    column_name,
    column_type,
    column_default
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name = 'status';

-- 3. Verify cycle_reopening_events Table Architecture
SELECT
    column_name,
    ordinal_position,
    column_type,
    is_nullable,
    column_default,
    column_comment
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
ORDER BY ordinal_position;

-- 4. Verify Foreign Key Constraint on cycle_reopening_events
SELECT
    constraint_name,
    table_name,
    column_name,
    referenced_table_name,
    referenced_column_name
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND referenced_table_name IS NOT NULL;

-- 5. Verify Ledger Immutability Triggers
SELECT
    trigger_name,
    event_manipulation,
    event_object_table,
    action_timing,
    action_statement
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE trigger_schema = DATABASE()
  AND trigger_name IN ('trg_reopen_prevent_update', 'trg_reopen_prevent_delete');

-- 6. Integrity Diagnostic Summary (Pass/Fail Indicators)
SELECT
    'assessment_cycles.reopening_starts_at column' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name = 'reopening_starts_at'
  AND column_type = 'datetime(3)'
UNION ALL
SELECT
    'assessment_cycles.reopening_expires_at column' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name = 'reopening_expires_at'
  AND column_type = 'datetime(3)'
UNION ALL
SELECT
    'assessment_cycles.status enum values (COMPLETED, LOCKED)' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'assessment_cycles'
  AND column_name = 'status'
  AND column_type LIKE '%''COMPLETED''%'
  AND column_type LIKE '%''LOCKED''%'
UNION ALL
SELECT
    'cycle_reopening_events table (InnoDB)' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.TABLES
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND engine = 'InnoDB'
UNION ALL
SELECT
    'cycle_reopening_events.starts_at column (datetime(3) NOT NULL)' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND column_name = 'starts_at'
  AND column_type = 'datetime(3)'
  AND is_nullable = 'NO'
UNION ALL
SELECT
    'cycle_reopening_events.expires_at column (datetime(3) NOT NULL)' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND column_name = 'expires_at'
  AND column_type = 'datetime(3)'
  AND is_nullable = 'NO'
UNION ALL
SELECT
    'cycle_reopening_events.idx_reopening_window index' AS check_item,
    IF(COUNT(*) > 0, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.STATISTICS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND index_name = 'idx_reopening_window'
UNION ALL
SELECT
    'cycle_reopening_events.idx_reopening_cycle_time index' AS check_item,
    IF(COUNT(*) > 0, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.STATISTICS
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND index_name = 'idx_reopening_cycle_time'
UNION ALL
SELECT
    'cycle_reopening_events.fk_reopen_cycle foreign key' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE table_schema = DATABASE()
  AND table_name = 'cycle_reopening_events'
  AND constraint_name = 'fk_reopen_cycle'
  AND referenced_table_name = 'assessment_cycles'
UNION ALL
SELECT
    'trg_reopen_prevent_update trigger' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE trigger_schema = DATABASE()
  AND trigger_name = 'trg_reopen_prevent_update'
UNION ALL
SELECT
    'trg_reopen_prevent_delete trigger' AS check_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS result
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE trigger_schema = DATABASE()
  AND trigger_name = 'trg_reopen_prevent_delete';

-- ============================================================================
-- END OF POST-MIGRATION VALIDATION
-- ============================================================================

