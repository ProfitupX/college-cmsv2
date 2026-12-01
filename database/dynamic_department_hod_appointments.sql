-- =============================================================================
-- MarkHub — Dynamic Department HOD Appointments Migration (Additive Schema Proposal)
-- Description: Creates the department_hod_appointments mapping table to support
--              dynamic HOD appointments, historical tracking, and dynamic authorization.
-- Constraints: Enforces AT MOST ONE active HOD per department via virtual generated
--              columns and unique index. Preserves full historical audit log.
-- Compatibility: MySQL 8.4 LTS / MySQL 8.0 compatible.
-- Seed Data:   Initial S&H appointment seed is COMMENTED OUT; NO appointment is currently seeded.
--              Requires an officially confirmed effective date before seeding. Do not invent a date.
-- Status:      STANDALONE PROPOSAL ONLY — DO NOT EXECUTE ON PRODUCTION WITHOUT APPROVAL.
-- =============================================================================

CREATE TABLE IF NOT EXISTS department_hod_appointments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  department_code VARCHAR(32) NOT NULL,
  department_name VARCHAR(150) NOT NULL,
  staff_id VARCHAR(20) NOT NULL,
  effective_from DATETIME NOT NULL,
  effective_to DATETIME NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  notes VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  -- Backward-compatibility virtual column aliases for legacy queries
  appointed_at DATETIME GENERATED ALWAYS AS (effective_from) VIRTUAL,
  relieved_at DATETIME GENERATED ALWAYS AS (effective_to) VIRTUAL,

  -- Enforces AT MOST ONE active HOD per department at the database engine level
  -- without relying on duplicate/arbitrary departments.id rows.
  active_department_code VARCHAR(32) GENERATED ALWAYS AS (
    CASE WHEN is_active = 1 THEN department_code ELSE NULL END
  ) VIRTUAL,

  active_department_name VARCHAR(150) GENERATED ALWAYS AS (
    CASE WHEN is_active = 1 THEN department_name ELSE NULL END
  ) VIRTUAL,

  -- Foreign key constraint to staffs(id) only (departments table has duplicate rows and no FK references)
  CONSTRAINT fk_dha_staff FOREIGN KEY (staff_id)
    REFERENCES staffs (id) ON DELETE RESTRICT ON UPDATE CASCADE,

  -- Date & pairwise canonical identity CHECK constraints (enforced in MySQL 8.0.16+ and MySQL 8.4)
  CONSTRAINT chk_dha_dept_pair CHECK (
    (department_code = 'IT'    AND department_name = 'Information Technology') OR
    (department_code = 'CSE'   AND department_name = 'Computer Science and Engineering') OR
    (department_code = 'AI&DS' AND department_name = 'Artificial Intelligence and Data Science') OR
    (department_code = 'EEE'   AND department_name = 'Electrical and Electronics Engineering') OR
    (department_code = 'ECE'   AND department_name = 'Electronics and Communication Engineering') OR
    (department_code = 'MECH'  AND department_name = 'Mechanical Engineering') OR
    (department_code = 'CIVIL' AND department_name = 'Civil Engineering') OR
    (department_code = 'S&H'   AND department_name = 'Science and Humanities')
  ),
  CONSTRAINT chk_dha_dates CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT chk_dha_is_active CHECK (is_active IN (0, 1)),
  CONSTRAINT chk_dha_active_no_end CHECK (is_active = 0 OR effective_to IS NULL),

  -- Unique indexes enforcing single active HOD per department
  UNIQUE KEY uq_active_dept_code (active_department_code),
  UNIQUE KEY uq_active_dept_name (active_department_name),

  -- Performance and lookup secondary indexes
  KEY idx_dept_code_active (department_code, is_active),
  KEY idx_dept_active (department_name, is_active),
  KEY idx_staff_active (staff_id, is_active),
  KEY idx_effective_dates (effective_from, effective_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- Configurable Initial Appointment Seed Template (UNEXECUTED PROPOSAL ONLY)
-- IMPORTANT: The initial appointment effective date has NOT been verified.
-- Do NOT execute this seed until an authorized appointment date is supplied and confirmed
-- by College Administration. The statement below is commented out as a configurable template.
-- =============================================================================
--
-- SET @authorized_effective_from = 'YYYY-MM-DD 00:00:00'; -- Supply authorized appointment date
--
-- INSERT INTO department_hod_appointments (
--   department_code,
--   department_name,
--   staff_id,
--   effective_from,
--   effective_to,
--   is_active,
--   notes
-- )
-- SELECT
--   'S&H',
--   'Science and Humanities',
--   s.id,
--   @authorized_effective_from,
--   NULL,
--   1,
--   'Authorized appointment — Dr. C. Chithra as HOD of Science and Humanities'
-- FROM staffs s
-- WHERE s.id = 'FAC002' AND s.role = 'hod' AND s.department = 'Science and Humanities'
--   AND NOT EXISTS (
--     SELECT 1 FROM department_hod_appointments dha
--     WHERE (dha.department_code = 'S&H' OR dha.department_name = 'Science and Humanities') AND dha.is_active = 1
--   );
