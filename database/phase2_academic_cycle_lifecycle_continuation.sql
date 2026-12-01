-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: LIFECYCLE MANAGEMENT (CONTINUATION)
-- ============================================================================
-- File: database/phase2_academic_cycle_lifecycle_continuation.sql
-- Scope: Safe continuation for markhub_phase2_test following partial execution
--        of database/phase2_academic_cycle_lifecycle.sql.
-- Compatible with: MySQL Server 26.10 / 8.0+
--
-- Prerequisite State:
--  - assessment_cycles.status ENUM already includes 'COMPLETED' and 'LOCKED'.
--  - Both reopening columns ('reopening_starts_at', 'reopening_expires_at') are absent.
--
-- Applied by this Continuation:
--  1. Ordinary ALTER TABLE ADD COLUMN with COMMENT preceding AFTER clause.
--  2. Create cycle_reopening_events immutable audit ledger.
--  3. Install database-level append-only immutability triggers.
--  4. Comprehensive read-only verification queries.
--
-- Safety Guarantees:
--  - Zero modification to existing academic years, assessment cycles, or marks.
--  - Compatible with standard MySQL DDL grammar across MySQL 8.x and 26.x.
--  - Zero external dependencies or stored procedure overhead.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Add Reopening Columns to assessment_cycles (COMMENT before AFTER)
-- ----------------------------------------------------------------------------
ALTER TABLE `assessment_cycles`
    ADD COLUMN `reopening_starts_at` DATETIME(3) NULL 
        COMMENT 'Custom exceptional reopening window start timestamp' 
        AFTER `marks_entry_deadline`,
    ADD COLUMN `reopening_expires_at` DATETIME(3) NULL 
        COMMENT 'Custom exceptional reopening window expiration timestamp' 
        AFTER `reopening_starts_at`;

-- ----------------------------------------------------------------------------
-- 2. Create cycle_reopening_events: Immutable Append-Only Audit Ledger
-- ----------------------------------------------------------------------------
CREATE TABLE `cycle_reopening_events` (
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

-- ----------------------------------------------------------------------------
-- 3. Database-Level Immutability Triggers for Audit Ledger Integrity
-- ----------------------------------------------------------------------------
DELIMITER $$
CREATE TRIGGER `trg_reopen_prevent_update`
BEFORE UPDATE ON `cycle_reopening_events`
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'SECURITY VIOLATION: cycle_reopening_events is an immutable append-only ledger. Updates are strictly prohibited.';
END$$
DELIMITER ;

DELIMITER $$
CREATE TRIGGER `trg_reopen_prevent_delete`
BEFORE DELETE ON `cycle_reopening_events`
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
    SET MESSAGE_TEXT = 'SECURITY VIOLATION: cycle_reopening_events is an immutable append-only ledger. Deletions are strictly prohibited.';
END$$
DELIMITER ;

-- ============================================================================
-- 4. POST-MIGRATION READ-ONLY VERIFICATION QUERIES
-- ============================================================================

-- Verification 1: Verify columns on assessment_cycles
SELECT 
    COLUMN_NAME, 
    DATA_TYPE, 
    COLUMN_TYPE, 
    IS_NULLABLE, 
    COLUMN_DEFAULT, 
    COLUMN_COMMENT
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'assessment_cycles'
  AND COLUMN_NAME IN ('reopening_starts_at', 'reopening_expires_at', 'status');

-- Verification 2: Verify audit table existence and storage engine
SELECT 
    TABLE_NAME, 
    ENGINE, 
    TABLE_ROWS, 
    TABLE_COMMENT
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events';

-- Verification 3: Verify foreign key constraints on cycle_reopening_events
SELECT 
    CONSTRAINT_NAME, 
    COLUMN_NAME, 
    REFERENCED_TABLE_NAME, 
    REFERENCED_COLUMN_NAME
FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'cycle_reopening_events'
  AND REFERENCED_TABLE_NAME IS NOT NULL;

-- Verification 4: Verify both append-only immutability triggers
SELECT 
    TRIGGER_NAME, 
    EVENT_MANIPULATION, 
    ACTION_TIMING, 
    ACTION_STATEMENT
FROM INFORMATION_SCHEMA.TRIGGERS
WHERE TRIGGER_SCHEMA = DATABASE()
  AND EVENT_OBJECT_TABLE = 'cycle_reopening_events';

-- Verification 5: Verify existing 8 assessment cycles remain untouched and PLANNED
SELECT 
    id, 
    academic_year_id, 
    name, 
    cycle_type, 
    status, 
    reopening_starts_at, 
    reopening_expires_at
FROM assessment_cycles
ORDER BY id ASC;

-- Verification 6: Verify existing 2 academic years remain untouched
SELECT 
    id, 
    code, 
    is_current
FROM academic_years
ORDER BY id ASC;
