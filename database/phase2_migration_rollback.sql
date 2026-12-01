-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: SAFE ROLLBACK SCRIPT
-- ============================================================================
-- File: database/phase2_migration_rollback.sql
-- Scope: Reversible Rollback for Phase 2 Migration
-- Safety: Preserves Phase 1 Baseline Structure & Data
-- Note: Run only if Phase 2 migration needs to be completely undone.
-- ============================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- 1. Drop Ledger Immutability Triggers
DROP TRIGGER IF EXISTS `trg_reopen_prevent_update`;
DROP TRIGGER IF EXISTS `trg_reopen_prevent_delete`;

-- 2. Safely Archive cycle_reopening_events Table (Preserving Historical Audit Records)
-- NOTE: In compliance with institutional audit regulations, cycle_reopening_events is NOT dropped.
-- It is safely renamed to `cycle_reopening_events_archive` to decouple it from production while
-- retaining 100% of historical authorization logs, timestamps, and justifications.
--
-- SEPARATELY CONFIRMED PURGE PROCEDURE (DATA-LOSS IMPLICATION):
-- If the Examination Cell explicitly certifies that audit history can be permanently destroyed:
--   DROP TABLE IF EXISTS `cycle_reopening_events_archive`;

SET @table_audit_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
);

-- Decouple foreign key prior to archival to prevent dangling reference to assessment_cycles
SET @fk_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND CONSTRAINT_NAME = 'fk_reopen_cycle'
);
SET @ddl_drop_fk = IF(
    @fk_exists > 0,
    'ALTER TABLE `cycle_reopening_events` DROP FOREIGN KEY `fk_reopen_cycle`',
    'SELECT "Foreign key fk_reopen_cycle does not exist on cycle_reopening_events" AS notice'
);
PREPARE stmt_drop_fk FROM @ddl_drop_fk;
EXECUTE stmt_drop_fk;
DEALLOCATE PREPARE stmt_drop_fk;

-- Archive existing audit table
SET @ddl_archive_audit = IF(
    @table_audit_exists > 0,
    'RENAME TABLE `cycle_reopening_events` TO `cycle_reopening_events_archive`',
    'SELECT "Table cycle_reopening_events does not exist; no archival required" AS notice'
);
PREPARE stmt_archive_audit FROM @ddl_archive_audit;
EXECUTE stmt_archive_audit;
DEALLOCATE PREPARE stmt_archive_audit;

-- 3. Remove reopening_starts_at and reopening_expires_at Columns from assessment_cycles
SET @col_starts_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'assessment_cycles'
      AND COLUMN_NAME = 'reopening_starts_at'
);

SET @ddl_drop_starts = IF(
    @col_starts_exists > 0,
    'ALTER TABLE `assessment_cycles` DROP COLUMN `reopening_starts_at`',
    'SELECT "Column reopening_starts_at does not exist in assessment_cycles" AS notice'
);

PREPARE stmt_drop_starts FROM @ddl_drop_starts;
EXECUTE stmt_drop_starts;
DEALLOCATE PREPARE stmt_drop_starts;

SET @col_expires_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'assessment_cycles'
      AND COLUMN_NAME = 'reopening_expires_at'
);

SET @ddl_drop_expires = IF(
    @col_expires_exists > 0,
    'ALTER TABLE `assessment_cycles` DROP COLUMN `reopening_expires_at`',
    'SELECT "Column reopening_expires_at does not exist in assessment_cycles" AS notice'
);

PREPARE stmt_drop_expires FROM @ddl_drop_expires;
EXECUTE stmt_drop_expires;
DEALLOCATE PREPARE stmt_drop_expires;

-- 4. Restore assessment_cycles status ENUM (Safe Handling for Existing COMPLETED Cycles)
-- NOTE: In MySQL STRICT_TRANS_TABLES mode, removing 'COMPLETED' while any cycle has status = 'COMPLETED'
-- will fail with Error 1265 (Data truncated). To prevent failure and prevent silent status corruption,
-- the script checks for existing COMPLETED cycles before reverting.
--
-- PROCEDURE IF COMPLETED CYCLES EXIST:
-- 1. Identify completed cycles: SELECT id, name, status FROM assessment_cycles WHERE status = 'COMPLETED';
-- 2. If appropriate under administrative protocol, explicitly transition to LOCKED:
--      UPDATE assessment_cycles SET status = 'LOCKED' WHERE status = 'COMPLETED';
-- 3. Then re-run this rollback script to complete full ENUM restoration.

SET @completed_cycles_count = (
    SELECT COUNT(*)
    FROM `assessment_cycles`
    WHERE `status` = 'COMPLETED'
);

SET @ddl_revert_status = IF(
    @completed_cycles_count = 0,
    'ALTER TABLE `assessment_cycles` MODIFY COLUMN `status` ENUM(''PLANNED'', ''ACTIVE'', ''LOCKED'', ''FROZEN'', ''ARCHIVED'') NOT NULL DEFAULT ''PLANNED''',
    'SELECT CONCAT("STATUS ENUM PRESERVED: ", @completed_cycles_count, " cycles currently have status = ''COMPLETED''. Column status ENUM was NOT reverted to prevent data truncation. Manually reclassify completed cycles if baseline reversion is required.") AS notice'
);

PREPARE stmt_revert_status FROM @ddl_revert_status;
EXECUTE stmt_revert_status;
DEALLOCATE PREPARE stmt_revert_status;

SET FOREIGN_KEY_CHECKS = 1;

-- ============================================================================
-- END OF ROLLBACK SCRIPT
-- ============================================================================

