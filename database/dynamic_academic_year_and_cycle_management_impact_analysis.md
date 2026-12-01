# Implementation Impact Analysis: Dynamic Academic Year & Assessment Cycle Management

**Document Reference:** `MH-AY-CYCLE-IMPACT-2026-V1`  
**Module:** Academic Year & Assessment Cycle Lifecycle Management  
**Status:** PROPOSED / PENDING ADMIN APPROVAL  
**Target Environments:** `markhub_phase2_test` (Isolated Verification) & `markhub_db` (Production)  

---

## Executive Summary

The objective of this enhancement is to extend MarkHub's Academic Cycle Management module from a static single-year model into a continuous, multi-year dynamic framework capable of supporting academic years `2026–2027`, `2027–2028`, `2028–2029`, and beyond without manual database interventions by developers.

### Key Architectural Finding
> [!IMPORTANT]
> **Zero Database Schema Migrations (DDL) are Required.**  
> Static schema inspection confirms that the existing tables `academic_years` and `assessment_cycles` were already architected with dynamic relational keys:
> - `academic_years.code` has a `UNIQUE KEY uq_ay_code`, allowing arbitrary continuous year codes.
> - `assessment_cycles` references `academic_year_id` with a composite `UNIQUE KEY uq_cycle_year_type (academic_year_id, cycle_type)`.
> - All cycle generation, duplication prevention, and continuous sequencing can be implemented entirely through transactional backend services and admin UI enhancements.

---

## 1. Existing Architecture & Affected Components

```mermaid
flowchart TD
    subgraph UI ["Frontend (Vite + React)"]
        AP["AdminPage.jsx<br/>(Academic Cycles Tab)"]
        DP["DashboardPage.jsx<br/>(Active Cycle Info)"]
        API["src/services/api.js<br/>(settingsAPI layer)"]
    end

    subgraph Backend ["Express Backend"]
        SR["server/routes/settings.js<br/>(Cycle & Year Management)"]
        CE["server/routes/cycleEnforcement.js<br/>(Server-side Write Guard)"]
        MR["server/routes/marks.js<br/>(Marks Entry API)"]
        CR["server/routes/classes.js<br/>(Class Promotion Barrier)"]
    end

    subgraph DB ["MySQL Database"]
        AY["academic_years<br/>(id, code, is_current)"]
        AC["assessment_cycles<br/>(academic_year_id, cycle_type, status)"]
        CRE["cycle_reopening_events<br/>(immutable audit ledger)"]
        MS["marks_sessions<br/>(academic_year_id, assessment_cycle_id)"]
    end

    AP --> API
    DP --> API
    API --> SR
    SR --> AY
    SR --> AC
    SR --> CRE
    CE --> AY
    CE --> AC
    MR --> CE
    CR --> AY
    CR --> AC
    MS --> AY
    MS --> AC
```

### Component Analysis & Impact Table

| Component | Current Implementation | Required Enhancement | Impact Level |
| :--- | :--- | :--- | :---: |
| **`database schema`** | Contains `academic_years`, `assessment_cycles`, `cycle_reopening_events`. | **Zero DDL changes.** All required tables, foreign keys, and unique constraints already exist. | **NONE** |
| **`server/routes/settings.js`** | Supports `GET /active-cycle`, `GET /cycles` (only `is_current=1`), `PATCH /cycles/:id/status`, and `POST /cycles/:id/reopen`. | Add `GET /academic-years`, `POST /academic-years`, `PATCH /academic-years/:id/current`, `POST /academic-years/:id/generate-cycles`, allow `?academicYearId=` on `GET /cycles`, and enforce IA1 → IA2 institutional sequence. | **MEDIUM** |
| **`server/routes/cycleEnforcement.js`** | Resolves `academic_years WHERE is_current = 1` and enforces cycle status. | **Zero changes needed.** Dynamically resolves whichever academic year is marked `is_current = 1`. | **NONE** |
| **`server/routes/marks.js`** | Delegates all cycle validation to `cycleEnforcement.js`. | **Zero changes needed.** Completely schema-driven. | **NONE** |
| **`server/routes/classes.js`** | Checks active cycles before class promotion via `JOIN academic_years`. | **Zero changes needed.** Dynamically joins current academic year. | **NONE** |
| **`src/services/api.js`** | Has basic cycle API calls; hardcoded fallback port 5000 updated to `import.meta.env.VITE_API_URL`. | Add client methods: `getAcademicYears`, `createAcademicYear`, `setCurrentAcademicYear`, `generateCycles`, updated `getCycles(ayId)`. | **LOW** |
| **`src/pages/AdminPage.jsx`** | Displays cycles for single active year; renders status buttons and reopen modal. | Add Academic Year Management selector bar, "Add Academic Year" modal with 4-cycle review, "Set Current Academic Year" action, and historical read-only mode. | **MEDIUM** |
| **`src/pages/DashboardPage.jsx`** | Displays active cycle info for HOD/Faculty via `settingsAPI.getActiveCycle()`. | **Zero changes needed.** Consumes resolved active cycle contract. | **NONE** |

---

## 2. Proposed Database Changes

### 2.1 Schema Definition Audit (Zero DDL)
As confirmed in [`database/phase1_baseline_markhub_phase2_test.sql`](file:///d:/college-cmsv2/database/phase1_baseline_markhub_phase2_test.sql#L170-L205):

1. **`academic_years` Table**:
   - `id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY`
   - `code VARCHAR(20) NOT NULL UNIQUE KEY uq_ay_code`
   - `start_date DATE NULL`, `end_date DATE NULL`
   - `is_current TINYINT(1) NOT NULL DEFAULT '0'`
   - `chk_ay_dates CHECK (end_date > start_date)`
2. **`assessment_cycles` Table**:
   - `id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY`
   - `academic_year_id INT UNSIGNED NOT NULL` (FK → `academic_years.id`)
   - `name VARCHAR(100) NOT NULL`
   - `cycle_type ENUM('ODD_INTERNAL_1','ODD_INTERNAL_2','EVEN_INTERNAL_1','EVEN_INTERNAL_2','SPECIAL')`
   - `status ENUM('PLANNED','ACTIVE','COMPLETED','LOCKED','FROZEN','ARCHIVED') NOT NULL DEFAULT 'PLANNED'`
   - `UNIQUE KEY uq_cycle_year_type (academic_year_id, cycle_type)`

### 2.2 Transactional Integrity Guarantee
When an Academic Year and its four assessment cycles are generated, the operation executes within a strict single database transaction:

```sql
START TRANSACTION;

-- 1. Insert new Academic Year (enforcing uq_ay_code)
INSERT INTO academic_years (code, start_date, end_date, is_current)
VALUES ('2027–2028', '2027-06-01', '2028-05-31', 0);

SET @new_ay_id = LAST_INSERT_ID();

-- 2. Insert Four Assessment Cycles with PLANNED status (enforcing uq_cycle_year_type)
INSERT INTO assessment_cycles (academic_year_id, name, cycle_type, status)
VALUES 
  (@new_ay_id, 'ODD Semester - Internal Assessment 1', 'ODD_INTERNAL_1', 'PLANNED'),
  (@new_ay_id, 'ODD Semester - Internal Assessment 2', 'ODD_INTERNAL_2', 'PLANNED'),
  (@new_ay_id, 'EVEN Semester - Internal Assessment 1', 'EVEN_INTERNAL_1', 'PLANNED'),
  (@new_ay_id, 'EVEN Semester - Internal Assessment 2', 'EVEN_INTERNAL_2', 'PLANNED');

COMMIT;
```
If any cycle insert fails or violates a duplicate key constraint, the transaction rolls back completely, leaving zero orphaned records.

---

## 3. Backend API Changes (`server/routes/settings.js`)

### 3.1 New Endpoints

#### 1. `GET /api/settings/academic-years`
- **Access:** Authenticated Users (Admin, HOD, Faculty).
- **Purpose:** Lists all academic years ordered by `start_date DESC`.
- **Response Payload:**
  ```json
  [
    {
      "id": 1,
      "code": "2026–2027",
      "startDate": "2026-06-01",
      "endDate": "2027-05-31",
      "isCurrent": 1,
      "cycleCount": 4,
      "activeCycles": 1
    },
    {
      "id": 2,
      "code": "2027–2028",
      "startDate": "2027-06-01",
      "endDate": "2028-05-31",
      "isCurrent": 0,
      "cycleCount": 4,
      "activeCycles": 0
    }
  ]
  ```

#### 2. `POST /api/settings/academic-years`
- **Access:** Admin only (`role === 'admin'`).
- **Validation Rules:**
  - `startYear` and `endYear` must be valid 4-digit integers.
  - Strict mathematical rule: `endYear === startYear + 1`.
  - Canonical label formatting: `${startYear}–${endYear}` (en-dash).
  - Duplicate check against `academic_years.code`.
- **Request Body:**
  ```json
  {
    "startYear": 2027,
    "endYear": 2028,
    "startDate": "2027-06-01",
    "endDate": "2028-05-31",
    "generateCycles": true
  }
  ```
- **Cycle Generation:** When `generateCycles: true`, atomically inserts the 4 standard cycles (`ODD_INTERNAL_1`, `ODD_INTERNAL_2`, `EVEN_INTERNAL_1`, `EVEN_INTERNAL_2`) in `PLANNED` status. Never activates any cycle automatically.

#### 3. `PATCH /api/settings/academic-years/:id/current`
- **Access:** Admin only.
- **Purpose:** Explicitly designates the current academic year.
- **Rule:** Uses a transaction to set `is_current = (CASE WHEN id = ? THEN 1 ELSE 0 END)`. Does NOT alter any cycle statuses or automatically trigger completions.

#### 4. `POST /api/settings/academic-years/:id/generate-cycles`
- **Access:** Admin only.
- **Purpose:** Idempotently generates any missing cycles from the 4-cycle manifest for an existing academic year.

### 3.2 Modified Endpoints

#### 1. `GET /api/settings/cycles?academicYearId=<id>`
- Query parameter `academicYearId` is optional.
- If omitted: defaults to `WHERE is_current = 1` (100% backward compatible with existing frontend).
- If provided: returns cycles and reopening events for the requested academic year.

#### 2. `PATCH /api/settings/cycles/:id/status` (Institutional Sequence Rule)
- **New Institutional Sequence Rule**:
  > **IA1 and IA2 must follow the institutional sequence. IA2 cannot become ACTIVE before IA1 is COMPLETED or LOCKED.**
- **Implementation**:
  When transitioning `ODD_INTERNAL_2` to `ACTIVE`:
  ```sql
  SELECT status FROM assessment_cycles 
  WHERE academic_year_id = ? AND cycle_type = 'ODD_INTERNAL_1';
  ```
  If `ODD_INTERNAL_1` status is not `COMPLETED`, `LOCKED`, or `ARCHIVED` (e.g. still in `PLANNED` or `ACTIVE`), the transition is rejected with HTTP 400:
  `"Sequence violation: ODD IA2 cannot become ACTIVE before ODD IA1 is COMPLETED or LOCKED."`
  *(Symmetrically enforced for `EVEN_INTERNAL_2` requiring `EVEN_INTERNAL_1`).*

---

## 4. Frontend UI Changes (`src/pages/AdminPage.jsx`)

The "Academic Cycles" tab in [`src/pages/AdminPage.jsx`](file:///d:/college-cmsv2/src/pages/AdminPage.jsx#L1238) will be enhanced with three coordinated UI sections:

### 4.1 Section A: Academic Year Management Bar
- **Academic Year Dropdown**:
  - Displays all registered academic years (e.g., `2026–2027 [CURRENT]`, `2027–2028`).
  - Selecting an academic year updates the cycle view to that year's 4 cycles.
- **Current Year Badge**:
  - Prominent green pill badge on the designated current year.
- **Action Buttons**:
  - `[+ Add Academic Year]` button (opens modal).
  - `[Set as Current Academic Year]` button: Enabled when viewing a non-current year. Clicking prompts an explicit Admin confirmation modal before switching.

### 4.2 Section B: "Add Academic Year" Modal
- **Form Controls**:
  - Start Year input (`2027`).
  - End Year input (auto-populated to `2028`, disabled/validated to `startYear + 1`).
  - Generated Label Preview: `2027–2028`.
  - Academic Dates: Default Start Date (`2027-06-01`) and End Date (`2028-05-31`).
  - Toggle / Checkbox: `[x] Generate Four Assessment Cycles` (Enabled by default).
- **Four-Cycle Review Box**:
  Displays a summary of the 4 cycles that will be generated:
  1. `ODD IA1` (`ODD_INTERNAL_1`) – Initial Status: `PLANNED`
  2. `ODD IA2` (`ODD_INTERNAL_2`) – Initial Status: `PLANNED`
  3. `EVEN IA1` (`EVEN_INTERNAL_1`) – Initial Status: `PLANNED`
  4. `EVEN IA2` (`EVEN_INTERNAL_2`) – Initial Status: `PLANNED`
- **Notice**: *"Cycles will be created in PLANNED status. No cycle will be activated automatically."*

### 4.3 Section C: Multi-Year Assessment Cycle Viewer
- Renders the 4 cycles for the selected academic year.
- **Parity Division**: Separate ODD and EVEN sections maintained.
- **Historical View Banner**: If viewing an older/non-current academic year, a top banner alerts the admin:
  *"Viewing Historical Academic Year (2026–2027). All marks sessions are permanently associated with their historical cycle."*
- **Sequence Error Modal**: If an administrator attempts to activate IA2 while IA1 is still `PLANNED`, a warning dialog explains that IA1 must be completed or locked first.

---

## 5. Compatibility & Migration Plan

### 5.1 Historical Marks & Legacy Sessions Preservation
- **Immutable Association**: In MySQL, `marks_sessions` references `academic_year_id` and `assessment_cycle_id`. Existing sessions remain permanently bound to their historical year and cycle IDs.
- **No Automatic Remapping**: Unmapped legacy sessions continue to be quarantined in read-only mode by [`cycleEnforcement.js`](file:///d:/college-cmsv2/server/routes/cycleEnforcement.js#L302) until certified by the Examination Cell.
- **Audit Logs Intact**: `cycle_reopening_events` records foreign keys to `assessment_cycles.id`, preserving the complete audit history across all past years.

### 5.2 Academic Regulations Compatibility
- **UG Regulation 2021**: Evaluated per class batch and course semester; fully compatible with continuous academic years.
- **PG Regulation 2025**:
  - Implements the marks-only architecture (100% continuous assessment without grades or GPA).
  - Completely decoupled from academic year IDs; continues running seamlessly.
- **Subject-Wise Exam Date**:
  - Stored in `marks_sessions.exam_date`. Completely independent of academic year definitions.

---

## 6. Risk Assessment & Rollback Plan

| Risk Description | Probability | Severity | Mitigation Strategy |
| :--- | :---: | :---: | :--- |
| **Accidental Activation of Future Year Cycle** | Low | High | Future academic years can be created in advance, but all their cycles default to `PLANNED`. The admin must explicitly navigate to the year and click "Activate". Furthermore, only one cycle per parity can be active at a time. |
| **Premature IA2 Activation** | Medium | Medium | Backend API strictly enforces that IA1 must be in `COMPLETED`, `LOCKED`, or `ARCHIVED` status before IA2 can transition to `ACTIVE`. |
| **Accidental Current Year Switch** | Low | High | Changing `is_current` requires an explicit Admin confirmation modal and is barred to non-admin roles. |
| **Duplicate Year Creation** | Low | Low | Database-level `UNIQUE KEY uq_ay_code` combined with backend validation prevents duplicate year labels. |

### Rollback Strategy
Because this enhancement requires **zero database schema migrations (DDL)**:
- No table drops, alters, or rollbacks are required.
- If needed, any newly created academic year records can simply be left in inactive/unselected status.
- Frontend and backend modifications are completely Git-revertible without affecting database integrity.

---

## Strict Safety & Governance Confirmation

- **Production / Protected Database Access**: None. (`college_cms`, `college_cms_verify`, and `markhub_db` were NOT accessed).
- **Database Operations**: Zero SQL statements or migrations executed.
- **Files Modified**: 0 application source files modified.
- **Background Tasks**: 0 running background tasks (`manage_task` checked and clean).
- **Next Step**: Awaiting user review and formal approval before implementing backend and frontend changes.
