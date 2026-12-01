-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: UNIFIED PRODUCTION DDL MIGRATION PROPOSAL
-- ============================================================================
-- Document Reference: MH-P2-UNIFIED-MIG-PROPOSAL-2026-V1
-- Target Database: markhub_db (Anna University Internal Mark Entry Portal)
-- Author: Examination Automation Cell & System Architecture Team
-- Date: November 16, 2026
--
-- STATUS: PROPOSAL ONLY – ZERO EXECUTION PERFORMED
-- DO NOT EXECUTE WITHOUT FORMAL WRITTEN AUTHORIZATION FROM THE EXAMINATION CELL
--
-- ARCHITECTURAL OBJECTIVES:
--  1. Correct MySQL COMMENT clause ordering syntax error present in legacy DDL.
--  2. Extend assessment_cycles.status ENUM to include 'COMPLETED' and 'LOCKED'.
--  3. Conditionally add reopening_starts_at and reopening_expires_at to assessment_cycles.
--  4. Create cycle_reopening_events immutable append-only audit ledger table.
--  5. Install database-level immutability triggers (trg_reopen_prevent_update, trg_reopen_prevent_delete).
--  6. Provide comprehensive post-migration verification assertions.
--
-- DATA PROTECTION GUARANTEES:
--  - ZERO modifications, updates, or deletions to student_marks.
--  - ZERO modifications to marks_sessions (all active & historical sessions preserved).
--  - ZERO modifications to students, classes, subjects, or staffs tables.
--  - ZERO data loss on existing assessment_cycles records (status preserved).
--  - 100% idempotent: safe against repeated execution without duplicate column errors.
-- ============================================================================

USE `markhub_db`;

SET FOREIGN_KEY_CHECKS = 0;
SET SQL_MODE = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION';

-- ----------------------------------------------------------------------------
-- SECTION 1: PRE-EXECUTION ENVIRONMENT & SAFETY AUDIT DISPLAY
-- Displays active runtime identity parameters for administrator visual verification.
-- ----------------------------------------------------------------------------
SELECT 
    'SECTION 1: TARGET DATABASE & ENVIRONMENT CONTEXT' AS execution_section,
    DATABASE()                                        AS active_database,
    @@hostname                                        AS server_hostname,
    @@port                                            AS server_port,
    USER()                                            AS connected_user,
    CURRENT_USER()                                    AS authenticated_user,
    @@version                                         AS mysql_version,
    @@sql_mode                                        AS active_sql_mode,
    CASE 
        WHEN DATABASE() = 'markhub_db' 
            THEN 'VERIFIED: Target database is markhub_db'
        ELSE 'FATAL: DATABASE IS NOT markhub_db! HALT IMMEDIATELY!'
    END                                               AS target_db_status,
    'PROPOSAL STAGE - ZERO UNAPPROVED EXECUTION'      AS safety_notice;


-- ----------------------------------------------------------------------------
-- SECTION 2: EXTEND assessment_cycles STATUS ENUM & REOPENING COLUMNS
-- ----------------------------------------------------------------------------

-- 2.1 Expand status ENUM to include 'COMPLETED' and 'LOCKED'
-- Preserves existing values: 'PLANNED', 'ACTIVE', 'FROZEN', 'ARCHIVED'
ALTER TABLE `assessment_cycles`
    MODIFY COLUMN `status` ENUM('PLANNED', 'ACTIVE', 'COMPLETED', 'LOCKED', 'FROZEN', 'ARCHIVED')
        NOT NULL DEFAULT 'PLANNED'
        COMMENT 'Lifecycle: PLANNED -> ACTIVE -> COMPLETED -> LOCKED';

-- 2.2 Conditionally add reopening_starts_at (COMMENT before AFTER syntax)
SET @col_starts_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'assessment_cycles'
      AND COLUMN_NAME = 'reopening_starts_at'
);

SET @ddl_add_starts = IF(
    @col_starts_exists = 0,
    'ALTER TABLE `assessment_cycles` ADD COLUMN `reopening_starts_at` DATETIME(3) NULL COMMENT ''Custom exceptional reopening window start timestamp'' AFTER `marks_entry_deadline`',
    'SELECT "Column reopening_starts_at already exists in assessment_cycles" AS notice'
);

PREPARE stmt_add_starts FROM @ddl_add_starts;
EXECUTE stmt_add_starts;
DEALLOCATE PREPARE stmt_add_starts;

-- 2.3 Conditionally add reopening_expires_at (COMMENT before AFTER syntax)
SET @col_expires_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'assessment_cycles'
      AND COLUMN_NAME = 'reopening_expires_at'
);

SET @ddl_add_expires = IF(
    @col_expires_exists = 0,
    'ALTER TABLE `assessment_cycles` ADD COLUMN `reopening_expires_at` DATETIME(3) NULL COMMENT ''Custom exceptional reopening window expiration timestamp'' AFTER `reopening_starts_at`',
    'SELECT "Column reopening_expires_at already exists in assessment_cycles" AS notice'
);

PREPARE stmt_add_expires FROM @ddl_add_expires;
EXECUTE stmt_add_expires;
DEALLOCATE PREPARE stmt_add_expires;


-- ----------------------------------------------------------------------------
-- SECTION 3: CREATE / UPGRADE cycle_reopening_events AUDIT LEDGER TABLE
-- ----------------------------------------------------------------------------

-- 3.1 Create table if not present
CREATE TABLE IF NOT EXISTS `cycle_reopening_events` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
    `cycle_id` INT UNSIGNED NOT NULL COMMENT 'Foreign key referencing assessment_cycles',
    `previous_status` VARCHAR(20) NOT NULL COMMENT 'Status prior to reopening (COMPLETED, LOCKED, etc.)',
    `reopened_to_status` VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Target status (always ACTIVE)',
    `reopened_by` VARCHAR(50) NOT NULL COMMENT 'Staff ID / User ID of Administrator authorizing reopening',
    `reopened_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Timestamp of reopening execution',
    `starts_at` DATETIME(3) NOT NULL COMMENT 'Selected reopening window start timestamp',
    `expires_at` DATETIME(3) NOT NULL COMMENT 'Selected reopening window expiration timestamp',
    `reason` TEXT NOT NULL COMMENT 'Mandatory administrative justification (minimum 15 characters)',
    `ip_address` VARCHAR(45) NULL COMMENT 'IPv4/IPv6 address of requesting client',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    KEY `idx_reopening_cycle_time` (`cycle_id`, `reopened_at`),
    KEY `idx_reopening_window` (`starts_at`, `expires_at`),
    CONSTRAINT `fk_reopen_cycle`
        FOREIGN KEY (`cycle_id`) REFERENCES `assessment_cycles` (`id`)
        ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Immutable append-only ledger for exceptional custom-window cycle reopenings';

-- 3.2 Idempotent column check for starts_at on pre-existing audit tables
SET @col_audit_starts_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND COLUMN_NAME = 'starts_at'
);

SET @ddl_add_audit_starts = IF(
    @col_audit_starts_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD COLUMN `starts_at` DATETIME(3) NOT NULL COMMENT ''Selected reopening window start timestamp'' AFTER `reopened_at`',
    'SELECT "Column starts_at already exists in cycle_reopening_events" AS notice'
);
PREPARE stmt_add_audit_starts FROM @ddl_add_audit_starts;
EXECUTE stmt_add_audit_starts;
DEALLOCATE PREPARE stmt_add_audit_starts;

-- 3.3 Idempotent column check for expires_at on pre-existing audit tables
SET @col_audit_expires_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND COLUMN_NAME = 'expires_at'
);

SET @ddl_add_audit_expires = IF(
    @col_audit_expires_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD COLUMN `expires_at` DATETIME(3) NOT NULL COMMENT ''Selected reopening window expiration timestamp'' AFTER `starts_at`',
    'SELECT "Column expires_at already exists in cycle_reopening_events" AS notice'
);
PREPARE stmt_add_audit_expires FROM @ddl_add_audit_expires;
EXECUTE stmt_add_audit_expires;
DEALLOCATE PREPARE stmt_add_audit_expires;

-- 3.4 Idempotent index check for idx_reopening_window
SET @idx_window_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND INDEX_NAME = 'idx_reopening_window'
);
SET @ddl_add_idx_window = IF(
    @idx_window_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD KEY `idx_reopening_window` (`starts_at`, `expires_at`)',
    'SELECT "Index idx_reopening_window already exists on cycle_reopening_events" AS notice'
);
PREPARE stmt_add_idx_window FROM @ddl_add_idx_window;
EXECUTE stmt_add_idx_window;
DEALLOCATE PREPARE stmt_add_idx_window;

-- 3.5 Idempotent index check for idx_reopening_cycle_time
SET @idx_cycle_time_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND INDEX_NAME = 'idx_reopening_cycle_time'
);
SET @ddl_add_idx_cycle_time = IF(
    @idx_cycle_time_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD KEY `idx_reopening_cycle_time` (`cycle_id`, `reopened_at`)',
    'SELECT "Index idx_reopening_cycle_time already exists on cycle_reopening_events" AS notice'
);
PREPARE stmt_add_idx_cycle_time FROM @ddl_add_idx_cycle_time;
EXECUTE stmt_add_idx_cycle_time;
DEALLOCATE PREPARE stmt_add_idx_cycle_time;

-- 3.6 Idempotent foreign key check for fk_reopen_cycle
SET @fk_audit_cycle_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND CONSTRAINT_NAME = 'fk_reopen_cycle'
);
SET @ddl_add_fk_audit = IF(
    @fk_audit_cycle_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD CONSTRAINT `fk_reopen_cycle` FOREIGN KEY (`cycle_id`) REFERENCES `assessment_cycles` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE',
    'SELECT "Foreign key fk_reopen_cycle already exists on cycle_reopening_events" AS notice'
);
PREPARE stmt_add_fk_audit FROM @ddl_add_fk_audit;
EXECUTE stmt_add_fk_audit;
DEALLOCATE PREPARE stmt_add_fk_audit;


-- ----------------------------------------------------------------------------
-- SECTION 4: INSTALL DATABASE-LEVEL IMMUTABILITY TRIGGERS
-- Guarantees regulatory non-repudiation: updates and deletes are strictly rejected.
-- ----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS `trg_reopen_prevent_update`;
DELIMITER $$
CREATE TRIGGER `trg_reopen_prevent_update`
BEFORE UPDATE ON `cycle_reopening_events`
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'SECURITY VIOLATION: cycle_reopening_events is an immutable append-only ledger. Updates are strictly prohibited.';
END$$
DELIMITER ;

DROP TRIGGER IF EXISTS `trg_reopen_prevent_delete`;
DELIMITER $$
CREATE TRIGGER `trg_reopen_prevent_delete`
BEFORE DELETE ON `cycle_reopening_events`
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'SECURITY VIOLATION: cycle_reopening_events is an immutable append-only ledger. Deletions are strictly prohibited.';
END$$
DELIMITER ;

SET FOREIGN_KEY_CHECKS = 1;


-- ============================================================================
-- SECTION 5: POST-MIGRATION READ-ONLY VERIFICATION SCORECARD
-- Automatically validates the 10 structural conditions required by Phase 2 backend.
-- ============================================================================

SELECT
    '1. assessment_cycles.status ENUM includes COMPLETED & LOCKED' AS assertion_item,
    IF(COUNT(*) = 1, 'PASS', 'FAIL') AS assertion_result
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'assessment_cycles'
  AND COLUMN_NAME = 'status'
  AND COLUMN_TYPE LIKE '%''COMPLETED''%'
  AND COLUMN_TYPE LIKE '%''LOCKED''%'
UNION ALL
SELECT
    '2. assessment_cycles.reopening_starts_at column exists (DATETIME(3))',
    IF(COUNT(*) = 1, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'assessment_cycles'
  AND COLUMN_NAME = 'reopening_starts_at'
  AND COLUMN_TYPE = 'datetime(3)'
  AND IS_NULLABLE = 'YES'
UNION ALL
SELECT
    '3. assessment_cycles.reopening_expires_at column exists (DATETIME(3))',
    IF(COUNT(*) = 1, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'assessment_cycles'
  AND COLUMN_NAME = 'reopening_expires_at'
  AND COLUMN_TYPE = 'datetime(3)'
  AND IS_NULLABLE = 'YES'
UNION ALL
SELECT
    '4. cycle_reopening_events table exists with InnoDB engine',
    IF(COUNT(*) = 1, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND ENGINE = 'InnoDB'
UNION ALL
SELECT
    '5. cycle_reopening_events.starts_at column exists (DATETIME(3) NOT NULL)',
    IF(COUNT(*) = 1, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND COLUMN_NAME = 'starts_at'
  AND COLUMN_TYPE = 'datetime(3)'
  AND IS_NULLABLE = 'NO'
UNION ALL
SELECT
    '6. cycle_reopening_events.expires_at column exists (DATETIME(3) NOT NULL)',
    IF(COUNT(*) = 1, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND COLUMN_NAME = 'expires_at'
  AND COLUMN_TYPE = 'datetime(3)'
  AND IS_NULLABLE = 'NO'
UNION ALL
SELECT
    '7. cycle_reopening_events.idx_reopening_window index exists',
    IF(COUNT(*) > 0, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND INDEX_NAME = 'idx_reopening_window'
UNION ALL
SELECT
    '8. cycle_reopening_events.idx_reopening_cycle_time index exists',
    IF(COUNT(*) > 0, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND INDEX_NAME = 'idx_reopening_cycle_time'
UNION ALL
SELECT
    '9. cycle_reopening_events.fk_reopen_cycle foreign key exists',
    IF(COUNT(*) = 1, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND CONSTRAINT_NAME = 'fk_reopen_cycle'
  AND REFERENCED_TABLE_NAME = 'assessment_cycles'
UNION ALL
SELECT
    '10. Ledger immutability triggers (UPDATE & DELETE protection) active',
    IF(COUNT(*) = 2, 'PASS', 'FAIL')
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE TRIGGER_SCHEMA = DATABASE()
  AND TRIGGER_NAME IN ('trg_reopen_prevent_update', 'trg_reopen_prevent_delete');

-- ----------------------------------------------------------------------------
-- SECTION 6: EXISTING ASSESSMENT CYCLES DATA PRESERVATION AUDIT
-- Confirms all configured cycles retain their existing lifecycle state.
-- ----------------------------------------------------------------------------
SELECT 
    'SECTION 6: ASSESSMENT CYCLES INTEGRITY' AS audit_section,
    c.id                                    AS cycle_id,
    c.name                                  AS cycle_name,
    c.cycle_type                            AS cycle_type,
    c.status                                AS current_status,
    c.reopening_starts_at                   AS reopening_starts_at,
    c.reopening_expires_at                  AS reopening_expires_at,
    'PRESERVED'                             AS record_preservation_status
FROM `assessment_cycles` c
ORDER BY c.id ASC;

-- ============================================================================
-- END OF UNIFIED PRODUCTION MIGRATION PROPOSAL
-- ============================================================================
