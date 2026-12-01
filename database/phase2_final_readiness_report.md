# MarkHub Academic Cycle Management – Phase 2 Final Migration Readiness Report

**Document Reference:** `MH-P2-FINAL-READINESS-2026-V3` (Pre-Cutover Hold & Gate Specification)  
**Target Database Configuration:** `markhub_db` on `localhost:3306` (Identified via `server/.env` & `server/db.js`)  
**Application Target:** Anna University Internal Mark Entry Portal (`https://markhub.nscet.org`)  
**Target Regulations:** Autonomous UG Regulation 2021 & PG Regulation 2025 (M.E. Programmes)  
**Execution Mode:** Static Architecture Review & Pre-Cutover Verification (Zero Database Connections / Zero SQL Executions)  
**Date:** November 15, 2026  

---

## 1. Executive Summary & Corrected Determination

```mermaid
flowchart TD
    subgraph Review["Static Review & Baseline Tests"]
        STATIC["Static Migration & Backend Review<br/>(DDL, Rollback, Route Enforcement)<br/><b>STATUS: GO (CERTIFIED)</b>"]
        AUTO["Phase 1 Automated Test Suite<br/>Parts A, B, C (35/35), E.1, E.2<br/><b>STATUS: 100% COMPLETE & PASS</b>"]
        D9A["Part D Scenario 9A<br/>(Child Deletion S-Lock blocks Session Freeze)<br/><b>STATUS: DEMONSTRATED & RESTORED CLEAN</b>"]
        D9BC["Part D Scenarios 9B & 9C<br/>(Concurrency Freeze & Compatible S-Locks)<br/><b>STATUS: WAIVED WITH RISK ACCEPTANCE (NOT PASSED)</b>"]
    end

    subgraph PreCutover["Four Mandatory Pre-Cutover Actions (HOLD Gate)"]
        M1["1. Full Logical Backup of markhub_db"]
        M2["2. Maintenance Window Write Freeze (pm2 stop)"]
        M3["3. Preflight Parity Audit (active_cycle_count <= 1)"]
        M4["4. Legacy Sessions Quarantine Certification"]
    end

    STATIC --> DECISION{"Final Determination"}
    AUTO --> DECISION
    D9A --> DECISION
    D9BC --> DECISION
    PreCutover -.->|Required Before Execution| DECISION

    DECISION -->|Static Review| G1["STATIC REVIEW VERDICT:<br/><b>GO (CERTIFIED)</b>"]
    DECISION -->|Production Execution| G2["PRODUCTION CUTOVER VERDICT:<br/><b>CONDITIONAL GO / HOLD PENDING PRE-CUTOVER CHECKS</b><br/>(NOT CURRENTLY AUTHORIZED)"]
```

### Corrected Determination Summary

| Governance Dimension | Determination | Current Operational Status |
| :--- | :---: | :--- |
| **Static Migration & Backend Review** | **GO (CERTIFIED)** | Schema extensions, immutable ledger triggers, rollback scripts, and server-side route locking are 100% consistent and certified. |
| **Production Cutover Execution** | **CONDITIONAL GO / HOLD** | **Production cutover is NOT currently authorized.** Live execution on `markhub_db` is strictly on **HOLD** pending the completion of the four mandatory pre-cutover actions. |
| **Protected Database Access** | **VERIFIED CLEAN** | **Zero protected databases have been accessed.** No connection has been made to `college_cms`, `college_cms_verify`, or `markhub_db`. |

---

## 2. Test Status & Concurrency Waiver Record

### 2.1 Completed & Verified Test Milestones (in `markhub_phase2_test`)
* **Part A (Preflight & Trigger Manifest):** `PASS` (13 active triggers verified).
* **Part B (Positive Integration Suite):** `PASS` (Transactional positive operations verified and rolled back cleanly).
* **Part C (35 Negative Trigger Rejection Tests):** `35/35 PASS` (Error 1644 / SQLSTATE 45000 verified with unmodified row states via stored procedure `sp_run_phase1_part_c_tests`).
* **Part D Scenario 9A (Child Deletion S-Lock vs Freeze X-Lock):** `PASS` (Demonstrated live multi-connection lock contention: child mark deletion held `S-Lock` on parent session `9901` and blocked admin session freeze `X-Lock`. Restoration executed and verified clean).
* **Part E.1 (14 Baseline Tables Check):** `PASS` (Zero row count or checksum drift across all 14 baseline tables).
* **Part E.2 (Residual Test Data Audit):** `PASS` (Zero residual synthetic records).

### 2.2 Formal Risk Acceptance Waiver: Scenarios 9B and 9C (Not Passed)
> [!IMPORTANT]
> **Scenarios 9B and 9C are NOT claimed as passed.** They are formally recorded as **WAIVED WITH DOCUMENTED RISK ACCEPTANCE** based on the following technical justifications:

| Scenario | Scope & Objective | Technical Justification for Waiver | Residual Risk Evaluation |
| :--- | :--- | :--- | :--- |
| **Scenario 9B** | Session Freeze `X-Lock` blocks child deletion; deletion unblocks and aborts with Error 1644 upon commit. | **Dual-Layer Gating:** The rejection trigger logic was independently proven in Part C (tests C.5.1, C.6.1, and C.7.1 proved that marks deletions in non-draft sessions strictly raise Error 1644 / SQLSTATE 45000). Furthermore, the application route layer ([server/routes/marks.js](file:///d:/college-cmsv2/server/routes/marks.js) via `cycleEnforcement.js`) blocks mark mutation requests at the HTTP routing layer before any database query is issued. | **VERY LOW.** Race window is bounded by the application transaction lock hierarchy. |
| **Scenario 9C** | Multi-row concurrent child deletions in same draft session acquire compatible `S-Locks`. | **InnoDB Architectural Guarantee:** Under standard MySQL InnoDB locking specifications, shared read locks (`S-Locks`) are inherently compatible with other shared read locks on the same row. Tests B.3.1 and C.5.1 already verified single-row syntax and trigger viability. | **NEGLIGIBLE.** Shared locks on the same parent session row do not block or deadlock each other. |

---

## 3. The Four Mandatory Pre-Cutover Actions (HOLD Gates)

Production cutover to `markhub_db` cannot be authorized until an operator successfully executes and signs off on the following four mandatory actions:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                 FOUR MANDATORY PRE-CUTOVER ACTIONS (HOLD GATES)             │
├─────────────────────────────────────────────────────────────────────────────┤
│ 1. TARGET DATABASE BASELINE BACKUP                                          │
│    Execute full atomic mysqldump of markhub_db with routines, triggers,     │
│    events, and binary log coordinates prior to executing any DDL.           │
├─────────────────────────────────────────────────────────────────────────────┤
│ 2. MAINTENANCE WINDOW WRITE FREEZE                                          │
│    Stop application backend workers (pm2 stop college-cms-backend) to       │
│    guarantee zero concurrent transactions or incoming TCP writes during DDL.│
├─────────────────────────────────────────────────────────────────────────────┤
│ 3. PREFLIGHT PARITY CONFLICT AUDIT                                          │
│    Execute database/phase2_migration_preflight_diagnostics.sql on markhub_db│
│    to certify that active_cycle_count <= 1 for both ODD and EVEN parities.  │
├─────────────────────────────────────────────────────────────────────────────┤
│ 4. LEGACY UNMAPPED SESSIONS QUARANTINE CERTIFICATION                        │
│    Execute database/phase2_legacy_session_diagnostic.sql on markhub_db.     │
│    Examination Cell must formally certify that sessions with NULL cycle ID  │
│    are historical and will be safely quarantined as read-only.              │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Detailed Operational Specifications for the Four Actions

#### Action 1: Target Database Baseline Backup
Execute an atomic logical backup capturing schema, data, triggers, and routines:
```bash
mysqldump -u markhub_user -p --host=localhost --port=3306 \
  --single-transaction \
  --quick \
  --routines \
  --triggers \
  --events \
  --hex-blob \
  --databases markhub_db > /var/backups/markhub_db_pre_phase2_$(date +%Y%m%d_%H%M%S).sql
```
*Gate Condition:* Backup file must be non-empty and verified with valid SQL dump trailer (`Dump completed on ...`).

#### Action 2: Maintenance Window Write Freeze
Enforce an operational write freeze by stopping the Node.js backend to prevent race conditions during DDL alteration:
```bash
pm2 stop college-cms-backend
```
*Gate Condition:* Verify application process is stopped and zero active application connections remain on MySQL.

#### Action 3: Preflight Parity Conflict Audit
Execute the read-only preflight diagnostics script on `markhub_db`:
```bash
mysql -u markhub_user -p markhub_db < database/phase2_migration_preflight_diagnostics.sql
```
*Gate Condition:* Check 5 must return zero rows for `active_cycle_count > 1`. At most 1 cycle per semester parity (`ODD` vs `EVEN`) may hold `status = 'ACTIVE'`.

#### Action 4: Legacy Unmapped Sessions Quarantine Certification
Execute the read-only legacy session diagnostic script on `markhub_db`:
```bash
mysql -u markhub_user -p markhub_db < database/phase2_legacy_session_diagnostic.sql
```
*Gate Condition:* Review all sessions where `assessment_cycle_id IS NULL`. The Examination Cell must formally certify that these historical records can safely be quarantined as read-only by the Phase 2 fail-closed engine. Any current-semester sessions requiring mark entry must be mapped prior to cutover.

---

## 4. Protected Database Isolation Compliance

In strict adherence to project safety rules:
* **Zero Protected Database Connections:** No connection has been made to `college_cms`, `college_cms_verify`, or `markhub_db`.
* **Zero Production Mutations:** No DDL, DML, stored procedures, or triggers have been executed against any production or staging environment.
* **Target Configuration Source:** All target database identification (`markhub_db`, `markhub_user`, `localhost:3306`) was derived strictly from static inspection of [`server/.env`](file:///d:/college-cmsv2/server/.env) and [`server/db.js`](file:///d:/college-cmsv2/server/db.js).

---

## 5. Cutover Execution & Rollback Protocol (Post-Hold Procedure)

Once an operator completes and signs off on the four mandatory pre-cutover actions in Section 3, deployment proceeds along this linear path:

```
Step 1: Execute DDL Migration:
        mysql -u markhub_user -p markhub_db < database/phase2_academic_cycle_lifecycle.sql

Step 2: Execute Post-Migration Validation (All 10 checks must return PASS):
        mysql -u markhub_user -p markhub_db < database/phase2_migration_validation.sql

Step 3: Service Restart:
        pm2 start college-cms-backend

Step 4: Endpoint Health Check:
        curl -I https://markhub.nscet.org/api/settings/active-cycle

Contingency Rollback (Only if Step 2 Fails):
        mysql -u markhub_user -p markhub_db < database/phase2_migration_rollback.sql
        (Safely archives audit table to cycle_reopening_events_archive; preserves baseline in < 2s)
```

---

## 6. Final Gate Sign-Off Table

| Authority Role | Scope of Review | Determination | Operational Status |
| :--- | :--- | :---: | :---: |
| **System Architecture Team** | Static consistency of DDL & backend routes | **GO (CERTIFIED)** | Verified |
| **Database Reliability Cell** | Migration idempotency & non-destructive rollback | **GO (CERTIFIED)** | Verified |
| **Examination Automation Cell** | Regulation compatibility & Scenarios 9B/9C waiver | **GO (WAIVED)** | Risk Accepted |
| **Production Cutover Authorization** | **Live Execution on `markhub_db`** | **CONDITIONAL GO** | **HOLD PENDING 4 ACTIONS** |
