-- Migration: IA1 & IA2 Result Analysis HOD Subject Selection
-- Creates selection header and subject-detail tables so that:
--   1. A saved selection (including an explicit empty selection) is distinguished
--      from an unconfigured/pending selection.
--   2. The same HOD-approved subject selection applies to both IA1 and IA2.
--   3. Zero dependency on Phase 3 declaration tables.

CREATE TABLE IF NOT EXISTS `ia_result_analysis_selection_headers` (
  `id` int NOT NULL AUTO_INCREMENT,
  `academic_year` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `department` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `class_id` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `regulation` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `programme` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `year_label` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `semester` int NOT NULL,
  `selected_by_staff_id` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `selected_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ia_sel_header_scope` (`academic_year`, `semester`, `class_id`),
  KEY `idx_ia_sel_header_dept` (`department`),
  KEY `idx_ia_sel_header_class` (`class_id`),
  CONSTRAINT `fk_ia_sel_header_class` FOREIGN KEY (`class_id`) REFERENCES `classes` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ia_result_analysis_selection_subjects` (
  `id` int NOT NULL AUTO_INCREMENT,
  `header_id` int NOT NULL,
  `subject_id` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `is_selected` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ia_sel_header_subject` (`header_id`, `subject_id`),
  KEY `idx_ia_sel_subject_id` (`subject_id`),
  CONSTRAINT `fk_ia_sel_subject_header` FOREIGN KEY (`header_id`) REFERENCES `ia_result_analysis_selection_headers` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_ia_sel_subject_ref` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
