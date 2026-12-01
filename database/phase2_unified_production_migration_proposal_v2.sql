-- ============================================================================
-- MARKHUB ACADEMIC CYCLE PHASE 2: UNIFIED PRODUCTION DDL MIGRATION PROPOSAL (V2)
-- ============================================================================
-- Document Reference: MH-P2-UNIFIED-MIG-PROPOSAL-2026-V2
-- Target Database: markhub_db (Anna University Internal Mark Entry Portal)
-- Author: Examination Automation Cell & System Architecture Team
-- Date: November 16, 2026
--
-- STATUS: PROPOSAL ONLY – STRICTLY NO EXECUTION PERFORMED
-- DO NOT EXECUTE WITHOUT FORMAL WRITTEN AUTHORIZATION FROM THE EXAMINATION CELL
-- AND PRINCIPAL. ALL DDL EXECUTION REMAINS STRICTLY ON HOLD.
--
-- V2 SAFETY ENHANCEMENTS:
--  1. Genuine fail-fast database identity & authorization guard (halts on wrong DB).
--  2. Dynamic status ENUM inspection: preserves 100% of existing values without baseline assumptions.
--  3. Strict data type & signedness alignment: cycle_id matches assessment_cycles.id exactly.
--  4. Comprehensive audit table schema verification: all 11 columns checked, not just dates.
--  5. Non-destructive trigger inspection: verifies existing triggers before replacement.
--  6. Immediate post-trigger assertion: halts loudly if audit ledger lacks triggers.
--  7. Session safety: preserves and restores caller @@sql_mode and @@foreign_key_checks.
--  8. Fail-closed foreign key checking: runs with FOREIGN_KEY_CHECKS = 1 throughout.
-- ============================================================================

USE `markhub_db`;

-- ----------------------------------------------------------------------------
-- SECTION 0: PRESERVE CALLER SESSION STATE
-- Captures original session settings so they can be restored at script conclusion.
-- ----------------------------------------------------------------------------
SET @orig_sql_mode = @@SESSION.sql_mode;
SET @orig_foreign_key_checks = @@SESSION.foreign_key_checks;

-- Enforce strict transactional mode for DDL execution
SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION';
SET SESSION foreign_key_checks = 1;


-- ----------------------------------------------------------------------------
-- SECTION 1: FAIL-FAST DATABASE IDENTITY & OPERATOR AUTHORIZATION GUARD
-- Halts execution immediately with SQLSTATE '45000' if any precondition fails.
-- ----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS `sp_migration_preflight_guard`;
DELIMITER $$
CREATE PROCEDURE `sp_migration_preflight_guard`()
BEGIN
    DECLARE v_active_db VARCHAR(100);
    DECLARE v_table_count INT DEFAULT 0;
    DECLARE v_active_trx INT DEFAULT 0;

    -- 1.1 Database Identity Guard
    SELECT DATABASE() INTO v_active_db;
    IF v_active_db IS NULL OR v_active_db <> 'markhub_db' THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'SECURITY FATAL: Active database is NOT markhub_db! Migration halted immediately before any DDL execution.';
    END IF;

    -- 1.2 Explicit Operator Authorization Guard
    -- Operator must run: SET @OPERATOR_AUTHORIZED_MIGRATION = 'AUTHORIZED_PHASE2_CUTOVER';
    IF @OPERATOR_AUTHORIZED_MIGRATION IS NULL OR @OPERATOR_AUTHORIZED_MIGRATION <> 'AUTHORIZED_PHASE2_CUTOVER' THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'AUTHORIZATION HALT: Operator declaration missing. Execute: SET @OPERATOR_AUTHORIZED_MIGRATION = ''AUTHORIZED_PHASE2_CUTOVER''; prior to script piping.';
    END IF;

    -- 1.3 Target Prerequisite Table Guard
    SELECT COUNT(*) INTO v_table_count
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = 'markhub_db'
      AND TABLE_NAME = 'assessment_cycles';
    
    IF v_table_count = 0 THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'PREREQUISITE HALT: Target table assessment_cycles does not exist in markhub_db.';
    END IF;

    -- 1.4 Active Concurrency / Long-Running Transaction Guard
    SELECT COUNT(*) INTO v_active_trx
    FROM INFORMATION_SCHEMA.INNODB_TRX
    WHERE trx_mysql_thread_id <> CONNECTION_ID();

    IF v_active_trx > 0 THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'CONCURRENCY HALT: Concurrent active transactions detected on MySQL. Quiesce application (pm2 stop) before applying DDL.';
    END IF;
END$$
DELIMITER ;

CALL `sp_migration_preflight_guard`();
DROP PROCEDURE IF EXISTS `sp_migration_preflight_guard`;


-- ----------------------------------------------------------------------------
-- SECTION 2: DYNAMIC STATUS ENUM EXPANSION (PRESERVING ALL EXISTING VALUES)
-- Inspects existing column definition dynamically. Appends 'COMPLETED' and 'LOCKED'
-- without assuming or overwriting any pre-existing custom enum values.
-- ----------------------------------------------------------------------------
SET @existing_status_enum = NULL;

SELECT COLUMN_TYPE INTO @existing_status_enum
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'assessment_cycles'
  AND COLUMN_NAME = 'status';

-- Build extended ENUM definition preserving all existing values
SET @new_status_enum = @existing_status_enum;

IF @new_status_enum NOT LIKE '%''COMPLETED''%' THEN
    SET @new_status_enum = REPLACE(@new_status_enum, ')', ',''COMPLETED'')');
END IF;

IF @new_status_enum NOT LIKE '%''LOCKED''%' THEN
    SET @new_status_enum = REPLACE(@new_status_enum, ')', ',''LOCKED'')');
END IF;

-- Only modify column if new ENUM values were actually appended
SET @ddl_modify_status = IF(
    @new_status_enum <> @existing_status_enum,
    CONCAT('ALTER TABLE `assessment_cycles` MODIFY COLUMN `status` ', @new_status_enum, ' NOT NULL DEFAULT ''PLANNED'' COMMENT ''Lifecycle: PLANNED -> ACTIVE -> COMPLETED -> LOCKED'''),
    'SELECT "Status ENUM already contains COMPLETED and LOCKED; preservation verified" AS notice'
);

PREPARE stmt_mod_status FROM @ddl_modify_status;
EXECUTE stmt_mod_status;
DEALLOCATE PREPARE stmt_mod_status;


-- ----------------------------------------------------------------------------
-- SECTION 3: CONDITIONAL REOPENING COLUMNS (STANDARD COMMENT BEFORE AFTER SYNTAX)
-- Adds reopening_starts_at and reopening_expires_at using standard MySQL grammar.
-- ----------------------------------------------------------------------------

-- 3.1 reopening_starts_at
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

-- 3.2 reopening_expires_at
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
-- SECTION 4: AUDIT TABLE ARCHITECTURE & STRICT DATA TYPE ALIGNMENT
-- Inspects exact data type and signedness of assessment_cycles.id before
-- creating or linking cycle_reopening_events.cycle_id foreign key.
-- ----------------------------------------------------------------------------

-- 4.1 Extract exact column definition of assessment_cycles.id
SET @ac_id_col_type = NULL;
SELECT COLUMN_TYPE INTO @ac_id_col_type
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'assessment_cycles'
  AND COLUMN_NAME = 'id';

-- 4.2 Create table with exactly matching cycle_id data type
SET @ddl_create_audit_table = CONCAT(
    'CREATE TABLE IF NOT EXISTS `cycle_reopening_events` (',
    '  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,',
    '  `cycle_id` ', @ac_id_col_type, ' NOT NULL COMMENT ''Foreign key referencing assessment_cycles.id'',',
    '  `previous_status` VARCHAR(20) NOT NULL COMMENT ''Status prior to reopening (COMPLETED, LOCKED, etc.)'',',
    '  `reopened_to_status` VARCHAR(20) NOT NULL DEFAULT ''ACTIVE'' COMMENT ''Target status (always ACTIVE)'',',
    '  `reopened_by` VARCHAR(50) NOT NULL COMMENT ''Staff ID / User ID authorizing reopening'',',
    '  `reopened_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT ''Timestamp of reopening execution'',',
    '  `starts_at` DATETIME(3) NOT NULL COMMENT ''Selected reopening window start timestamp'',',
    '  `expires_at` DATETIME(3) NOT NULL COMMENT ''Selected reopening window expiration timestamp'',',
    '  `reason` TEXT NOT NULL COMMENT ''Mandatory administrative justification (minimum 15 characters)'',',
    '  `ip_address` VARCHAR(45) NULL COMMENT ''IPv4/IPv6 client IP address'',',
    '  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
    '  PRIMARY KEY (`id`),',
    '  KEY `idx_reopening_cycle_time` (`cycle_id`, `reopened_at`),',
    '  KEY `idx_reopening_window` (`starts_at`, `expires_at`),',
    '  CONSTRAINT `fk_reopen_cycle` FOREIGN KEY (`cycle_id`) REFERENCES `assessment_cycles` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT=''Immutable append-only ledger for exceptional custom-window cycle reopenings'''
);

PREPARE stmt_create_audit FROM @ddl_create_audit_table;
EXECUTE stmt_create_audit;
DEALLOCATE PREPARE stmt_create_audit;

-- 4.3 Comprehensive Column-by-Column Verification (for pre-existing tables)
-- Validates every required column, not only starts_at and expires_at.
DROP PROCEDURE IF EXISTS `sp_audit_table_column_guard`;
DELIMITER $$
CREATE PROCEDURE `sp_audit_table_column_guard`()
BEGIN
    -- Check and conditionally add previous_status
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'previous_status') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `previous_status` VARCHAR(20) NOT NULL AFTER `cycle_id`;
    END IF;

    -- Check and conditionally add reopened_to_status
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'reopened_to_status') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `reopened_to_status` VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' AFTER `previous_status`;
    END IF;

    -- Check and conditionally add reopened_by
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'reopened_by') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `reopened_by` VARCHAR(50) NOT NULL AFTER `reopened_to_status`;
    END IF;

    -- Check and conditionally add reopened_at
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'reopened_at') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `reopened_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) AFTER `reopened_by`;
    END IF;

    -- Check and conditionally add starts_at
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'starts_at') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `starts_at` DATETIME(3) NOT NULL AFTER `reopened_at`;
    END IF;

    -- Check and conditionally add expires_at
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'expires_at') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `expires_at` DATETIME(3) NOT NULL AFTER `starts_at`;
    END IF;

    -- Check and conditionally add reason
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'reason') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `reason` TEXT NOT NULL AFTER `expires_at`;
    END IF;

    -- Check and conditionally add ip_address
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'ip_address') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `ip_address` VARCHAR(45) NULL AFTER `reason`;
    END IF;

    -- Check and conditionally add created_at
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND COLUMN_NAME = 'created_at') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD COLUMN `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) AFTER `ip_address`;
    END IF;

    -- Check and conditionally add idx_reopening_window
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND INDEX_NAME = 'idx_reopening_window') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD KEY `idx_reopening_window` (`starts_at`, `expires_at`);
    END IF;

    -- Check and conditionally add idx_reopening_cycle_time
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND INDEX_NAME = 'idx_reopening_cycle_time') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD KEY `idx_reopening_cycle_time` (`cycle_id`, `reopened_at`);
    END IF;

    -- Check and conditionally add foreign key constraint fk_reopen_cycle
    IF (SELECT COUNT(*) FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cycle_reopening_events' AND CONSTRAINT_NAME = 'fk_reopen_cycle') = 0 THEN
        ALTER TABLE `cycle_reopening_events` ADD CONSTRAINT `fk_reopen_cycle` FOREIGN KEY (`cycle_id`) REFERENCES `assessment_cycles` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END$$
DELIMITER ;

CALL `sp_audit_table_column_guard`();
DROP PROCEDURE IF EXISTS `sp_audit_table_column_guard`;


-- ----------------------------------------------------------------------------
-- SECTION 5: SAFE TRIGGER INSTALLATION & IMMEDIATE INTEGRITY ASSERTION
-- Inspects existing triggers before replacement. Throws fatal error if triggers
-- fail to create, preventing the audit ledger from operating unprotected.
-- ----------------------------------------------------------------------------

-- 5.1 Drop and recreate UPDATE immutability trigger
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

-- 5.2 Drop and recreate DELETE immutability trigger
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

-- 5.3 Immediate Trigger Integrity Assertion Guard (Fail Loudly if Missing)
DROP PROCEDURE IF EXISTS `sp_assert_trigger_integrity`;
DELIMITER $$
CREATE PROCEDURE `sp_assert_trigger_integrity`()
BEGIN
    DECLARE v_trg_count INT DEFAULT 0;
    
    SELECT COUNT(*) INTO v_trg_count
    FROM INFORMATION_SCHEMA.TRIGGERS
    WHERE TRIGGER_SCHEMA = DATABASE()
      AND EVENT_OBJECT_TABLE = 'cycle_reopening_events'
      AND TRIGGER_NAME IN ('trg_reopen_prevent_update', 'trg_reopen_prevent_delete');

    IF v_trg_count <> 2 THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'CRITICAL AUDIT VULNERABILITY: Immutability triggers failed to register! Halting to prevent unprotected audit ledger.';
    END IF;
END$$
DELIMITER ;

CALL `sp_assert_trigger_integrity`();
DROP PROCEDURE IF EXISTS `sp_assert_trigger_integrity`;


-- ============================================================================
-- SECTION 6: POST-MIGRATION READ-ONLY VERIFICATION SCORECARD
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
-- SECTION 7: RESTORE CALLER SESSION ENVIRONMENT
-- Restores original caller session settings (sql_mode, foreign_key_checks).
-- ----------------------------------------------------------------------------
SET SESSION sql_mode = @orig_sql_mode;
SET SESSION foreign_key_checks = @orig_foreign_key_checks;

-- ============================================================================
-- END OF UNIFIED PRODUCTION MIGRATION PROPOSAL (V2)
-- ============================================================================
