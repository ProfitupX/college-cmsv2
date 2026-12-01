-- ============================================================================
-- MarkHub Phase 3 Migration: HOD Result Declaration, Snapshot & Audit Tables
-- Additive-only migration (zero alterations to existing tables)
-- ============================================================================

CREATE TABLE IF NOT EXISTS hod_result_declarations (
  id INT NOT NULL AUTO_INCREMENT,
  department VARCHAR(150) NOT NULL,
  session_label ENUM('internal1', 'internal2') NOT NULL,
  regulation ENUM('2021', '2025') NOT NULL,
  academic_year VARCHAR(20) NOT NULL,
  declared_by_staff_id VARCHAR(20) NOT NULL,
  declared_by_name VARCHAR(100) NOT NULL,
  status ENUM('approved', 'superseded') NOT NULL DEFAULT 'approved',
  subject_count INT NOT NULL DEFAULT 0,
  remarks TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_decl_dept_ctx (department, session_label, regulation, academic_year),
  KEY idx_decl_staff (declared_by_staff_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hod_declaration_subjects (
  id INT NOT NULL AUTO_INCREMENT,
  declaration_id INT NOT NULL,
  subject_id VARCHAR(20) NOT NULL,
  class_id VARCHAR(20) NOT NULL,
  session_id INT NOT NULL,
  session_label ENUM('internal1', 'internal2') NOT NULL,
  regulation ENUM('2021', '2025') NOT NULL,
  department VARCHAR(150) NOT NULL,
  publication_status ENUM('published', 'redeclaration_required', 'superseded') NOT NULL DEFAULT 'published',
  is_active TINYINT(1) NULL DEFAULT 1,
  snapshot_version INT NOT NULL DEFAULT 1,
  source_updated_at TIMESTAMP NULL,
  snapshot_json JSON NOT NULL,
  published_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_active_subject_pub (subject_id, class_id, session_label, is_active),
  KEY idx_pub_filter (is_active, session_label, regulation, publication_status),
  KEY idx_pub_dept (is_active, department, session_label, regulation),
  KEY idx_pub_decl (declaration_id),
  CONSTRAINT fk_hod_decl_sub_header
    FOREIGN KEY (declaration_id) REFERENCES hod_result_declarations(id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hod_declaration_audit_logs (
  id INT NOT NULL AUTO_INCREMENT,
  declaration_id INT NULL,
  subject_id VARCHAR(20) NOT NULL,
  class_id VARCHAR(20) NOT NULL,
  session_label ENUM('internal1', 'internal2') NOT NULL,
  regulation ENUM('2021', '2025') NOT NULL,
  department VARCHAR(150) NOT NULL,
  actor_staff_id VARCHAR(20) NOT NULL,
  actor_name VARCHAR(100) NOT NULL,
  previous_status VARCHAR(40) NULL,
  new_status VARCHAR(40) NOT NULL,
  snapshot_version INT NOT NULL DEFAULT 1,
  reason TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_audit_subject (subject_id, class_id, session_label, created_at),
  KEY idx_audit_dept (department, session_label, created_at),
  CONSTRAINT fk_hod_decl_audit_header
    FOREIGN KEY (declaration_id) REFERENCES hod_result_declarations(id)
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
