-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: LIFECYCLE MANAGEMENT & SERVER-SIDE LOCKING
-- ============================================================================
-- File: database/phase2_academic_cycle_lifecycle.sql
-- Architecture Specification: academic_cycle_implementation_design_phase2.md (V4)
-- Scope: Independent Phase 2 Migration Package (Phase 1 files untouched)
-- Author: Examination Automation Cell & System Architecture Team
-- Date: 2026-11-11
--
-- Approved Architectural Decisions:
--  1. Reopening Window: Custom Admin-selected start and end timestamps, server-side enforced on every write via MySQL NOW().
--  2. In-Flight Drafts: Unsubmitted drafts remain stored as 'draft', read-only.
--  3. Class Promotion Barrier: Block promotion if associated cycle is ACTIVE.
--  4. Migration Packaging: Independent Phase 2 DDL package.
-- ============================================================================

SET FOREIGN_KEY_CHECKS = 0;
SET SQL_MODE = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION';

-- ----------------------------------------------------------------------------
-- 1. Extend assessment_cycles: Add reopening_starts_at, reopening_expires_at and ensure ENUM statuses
-- ----------------------------------------------------------------------------
-- Status lifecycle: PLANNED -> ACTIVE -> COMPLETED -> LOCKED
-- Exceptional reopening: Sets status = 'ACTIVE' with custom Admin-selected starts_at and expires_at timestamps.

ALTER TABLE `assessment_cycles`
    MODIFY COLUMN `status` ENUM('PLANNED', 'ACTIVE', 'COMPLETED', 'LOCKED', 'FROZEN', 'ARCHIVED')
        NOT NULL DEFAULT 'PLANNED'
        COMMENT 'Lifecycle: PLANNED -> ACTIVE -> COMPLETED -> LOCKED';

-- Conditionally add reopening_starts_at if not present
SET @col_starts_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'assessment_cycles'
      AND COLUMN_NAME = 'reopening_starts_at'
);

SET @ddl_add_starts = IF(
    @col_starts_exists = 0,
    'ALTER TABLE `assessment_cycles` ADD COLUMN `reopening_starts_at` DATETIME(3) NULL AFTER `marks_entry_deadline` COMMENT ''Custom exceptional reopening window start timestamp''',
    'SELECT "Column reopening_starts_at already exists in assessment_cycles" AS notice'
);

PREPARE stmt_add_starts FROM @ddl_add_starts;
EXECUTE stmt_add_starts;
DEALLOCATE PREPARE stmt_add_starts;

-- Conditionally add reopening_expires_at if not present
SET @col_expires_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'assessment_cycles'
      AND COLUMN_NAME = 'reopening_expires_at'
);

SET @ddl_add_expires = IF(
    @col_expires_exists = 0,
    'ALTER TABLE `assessment_cycles` ADD COLUMN `reopening_expires_at` DATETIME(3) NULL AFTER `reopening_starts_at` COMMENT ''Custom exceptional reopening window expiration timestamp''',
    'SELECT "Column reopening_expires_at already exists in assessment_cycles" AS notice'
);

PREPARE stmt_add_expires FROM @ddl_add_expires;
EXECUTE stmt_add_expires;
DEALLOCATE PREPARE stmt_add_expires;

-- ----------------------------------------------------------------------------
-- 2. Create / Extend cycle_reopening_events: Immutable Append-Only Audit Ledger
-- ----------------------------------------------------------------------------
-- Records every exceptional reopening authorization with mandatory justification,
-- Admin-selected starts_at and expires_at timestamps, previous lifecycle status, and authorizer identity.

-- 2a. Create table if not present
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

-- 2b. Temporarily drop immutability triggers if updating an existing table to permit backfills
DROP TRIGGER IF EXISTS `trg_reopen_prevent_update`;
DROP TRIGGER IF EXISTS `trg_reopen_prevent_delete`;

-- 2c. Conditionally add and backfill starts_at for pre-existing audit tables
SET @col_audit_starts_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND COLUMN_NAME = 'starts_at'
);

SET @ddl_add_audit_starts = IF(
    @col_audit_starts_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD COLUMN `starts_at` DATETIME(3) NULL AFTER `reopened_at` COMMENT ''Selected reopening window start timestamp''',
    'SELECT "Column starts_at already exists in cycle_reopening_events" AS notice'
);
PREPARE stmt_add_audit_starts FROM @ddl_add_audit_starts;
EXECUTE stmt_add_audit_starts;
DEALLOCATE PREPARE stmt_add_audit_starts;

-- Backfill starts_at from reopened_at for existing rows
SET @dml_backfill_starts = IF(
    @col_audit_starts_exists = 0,
    'UPDATE `cycle_reopening_events` SET `starts_at` = `reopened_at` WHERE `starts_at` IS NULL',
    'SELECT "No backfill needed for starts_at" AS notice'
);
PREPARE stmt_backfill_starts FROM @dml_backfill_starts;
EXECUTE stmt_backfill_starts;
DEALLOCATE PREPARE stmt_backfill_starts;

SET @ddl_modify_audit_starts = IF(
    @col_audit_starts_exists = 0,
    'ALTER TABLE `cycle_reopening_events` MODIFY COLUMN `starts_at` DATETIME(3) NOT NULL COMMENT ''Selected reopening window start timestamp''',
    'SELECT "Column starts_at definition already verified" AS notice'
);
PREPARE stmt_modify_audit_starts FROM @ddl_modify_audit_starts;
EXECUTE stmt_modify_audit_starts;
DEALLOCATE PREPARE stmt_modify_audit_starts;

-- 2d. Conditionally add and backfill expires_at for pre-existing audit tables
SET @col_audit_expires_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND COLUMN_NAME = 'expires_at'
);

SET @ddl_add_audit_expires = IF(
    @col_audit_expires_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD COLUMN `expires_at` DATETIME(3) NULL AFTER `starts_at` COMMENT ''Selected reopening window expiration timestamp''',
    'SELECT "Column expires_at already exists in cycle_reopening_events" AS notice'
);
PREPARE stmt_add_audit_expires FROM @ddl_add_audit_expires;
EXECUTE stmt_add_audit_expires;
DEALLOCATE PREPARE stmt_add_audit_expires;

-- Backfill expires_at if NULL
SET @dml_backfill_expires = IF(
    @col_audit_expires_exists = 0,
    'UPDATE `cycle_reopening_events` SET `expires_at` = DATE_ADD(`reopened_at`, INTERVAL 48 HOUR) WHERE `expires_at` IS NULL',
    'SELECT "No backfill needed for expires_at" AS notice'
);
PREPARE stmt_backfill_expires FROM @dml_backfill_expires;
EXECUTE stmt_backfill_expires;
DEALLOCATE PREPARE stmt_backfill_expires;

SET @ddl_modify_audit_expires = IF(
    @col_audit_expires_exists = 0,
    'ALTER TABLE `cycle_reopening_events` MODIFY COLUMN `expires_at` DATETIME(3) NOT NULL COMMENT ''Selected reopening window expiration timestamp''',
    'SELECT "Column expires_at definition already verified" AS notice'
);
PREPARE stmt_modify_audit_expires FROM @ddl_modify_audit_expires;
EXECUTE stmt_modify_audit_expires;
DEALLOCATE PREPARE stmt_modify_audit_expires;

-- 2e. Conditionally add indexes if missing on pre-existing audit tables
SET @idx_audit_window_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND INDEX_NAME = 'idx_reopening_window'
);
SET @ddl_add_audit_window_idx = IF(
    @idx_audit_window_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD KEY `idx_reopening_window` (`starts_at`, `expires_at`)',
    'SELECT "Index idx_reopening_window already exists on cycle_reopening_events" AS notice'
);
PREPARE stmt_add_audit_window_idx FROM @ddl_add_audit_window_idx;
EXECUTE stmt_add_audit_window_idx;
DEALLOCATE PREPARE stmt_add_audit_window_idx;

SET @idx_audit_cycle_time_exists = (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'cycle_reopening_events'
      AND INDEX_NAME = 'idx_reopening_cycle_time'
);
SET @ddl_add_audit_cycle_time_idx = IF(
    @idx_audit_cycle_time_exists = 0,
    'ALTER TABLE `cycle_reopening_events` ADD KEY `idx_reopening_cycle_time` (`cycle_id`, `reopened_at`)',
    'SELECT "Index idx_reopening_cycle_time already exists on cycle_reopening_events" AS notice'
);
PREPARE stmt_add_audit_cycle_time_idx FROM @ddl_add_audit_cycle_time_idx;
EXECUTE stmt_add_audit_cycle_time_idx;
DEALLOCATE PREPARE stmt_add_audit_cycle_time_idx;

-- 2f. Conditionally add foreign key constraint if missing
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
-- 3. Database-Level Immutability Triggers for Audit Ledger Integrity
-- ----------------------------------------------------------------------------
-- Prevents UPDATE and DELETE operations on cycle_reopening_events to guarantee
-- non-repudiation and regulatory compliance.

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
-- END OF PHASE 2 LIFECYCLE MIGRATION
-- ============================================================================

