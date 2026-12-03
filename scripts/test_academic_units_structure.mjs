import assert from 'assert';
import {
  UG_DEPARTMENTS,
  PG_PROGRAMMES,
  ACADEMIC_UNITS_METRICS,
  getPGProgrammeByClass,
  mapClassToAcademicUnit,
  getPGProgrammeYearStatus
} from '../src/utils/academicProgrammes.js';
import { isPGClass, isPGSubject } from '../src/utils/pgRegulation2025.js';

console.log('======================================================');
console.log('🧪 TESTING MARKHUB 12 ACADEMIC UNITS & PG ARCHITECTURE');
console.log('======================================================\n');

// 1. Academic Unit Counts
console.log('📦 [1/5] Verifying 12 Academic Units (8 UG + 4 PG)...');
assert.strictEqual(UG_DEPARTMENTS.length, 8, 'Must have exactly 8 UG Departments');
assert.strictEqual(PG_PROGRAMMES.length, 4, 'Must have exactly 4 PG Programmes');
assert.strictEqual(ACADEMIC_UNITS_METRICS.totalAcademicUnits, 12, 'Total Academic Units must be 12');

const expectedUG = [
  'Computer Science and Engineering',
  'Information Technology',
  'Artificial Intelligence and Data Science',
  'Electronics and Communication Engineering',
  'Electrical and Electronics Engineering',
  'Civil Engineering',
  'Mechanical Engineering',
  'Science and Humanities'
];
expectedUG.forEach(name => {
  const found = UG_DEPARTMENTS.find(d => d.name === name);
  assert(found, `UG Department "${name}" must exist`);
  console.log(`  ✅ UG Department verified: ${name} (${found.shortName}) [${found.durationYears} Years, ${found.totalSemesters} Semesters]`);
});

const expectedPG = [
  { code: 'ME_CSE', name: 'M.E. Computer Science and Engineering', dept: 'Computer Science and Engineering' },
  { code: 'ME_EST', name: 'M.E. Embedded System Technologies', dept: 'Electronics and Communication Engineering' },
  { code: 'ME_SE', name: 'M.E. Structural Engineering', dept: 'Civil Engineering' },
  { code: 'ME_MFE', name: 'M.E. Manufacturing Engineering', dept: 'Mechanical Engineering' }
];
expectedPG.forEach(p => {
  const found = PG_PROGRAMMES.find(pg => pg.code === p.code);
  assert(found, `PG Programme "${p.code}" must exist`);
  assert.strictEqual(found.owningDepartment, p.dept, `Owning department for ${p.code} must be ${p.dept}`);
  console.log(`  ✅ PG Programme verified: ${found.name} (${found.code}) [Owned by: ${found.owningDepartment}]`);
});

// 2. Year & Semester Structure for all 4 PG Programmes
console.log('\n📦 [2/5] Verifying 2-Year / 4-Semester Structure for all 4 PG Programmes...');
PG_PROGRAMMES.forEach(prog => {
  assert.deepStrictEqual(prog.years, ['I', 'II'], `${prog.code} must support Years I and II`);
  assert.deepStrictEqual(prog.semesters, [1, 2, 3, 4], `${prog.code} must support Semesters 1, 2, 3, 4`);
  assert.deepStrictEqual(prog.yearSemesters['I'], [1, 2], `${prog.code} Year I must have Semesters 1 and 2`);
  assert.deepStrictEqual(prog.yearSemesters['II'], [3, 4], `${prog.code} Year II must have Semesters 3 and 4`);
  assert.strictEqual(prog.regulation, '2025', `${prog.code} regulation must be 2025`);
  console.log(`  ✅ ${prog.shortName}: I Year (Sem I, II) & II Year (Sem III, IV) confirmed`);
});

// 3. Mapping of the Six (6) Existing Production PG Classes
console.log('\n📦 [3/5] Verifying Mapping of All 6 Production PG Classes...');
const productionClasses = [
  { id: 'CL_1794909933', name: 'ME_SE_1', expectedProg: 'ME_SE', expectedYear: 'I', expectedSem: 1, year_label: 'I', semester: 1 },
  { id: 'CL_1794909988', name: 'ME_SE_II', expectedProg: 'ME_SE', expectedYear: 'II', expectedSem: 3, year_label: 'II', semester: 3 },
  { id: 'CL_1794306342', name: 'ME- I CSE', expectedProg: 'ME_CSE', expectedYear: 'I', expectedSem: 1, year_label: 'I', semester: 1 },
  { id: 'CL_1794909437', name: 'ME _ EST_I', expectedProg: 'ME_EST', expectedYear: 'I', expectedSem: 1, year_label: 'I', semester: 1 },
  { id: 'CL_1794910479', name: 'ME_MFE_I', expectedProg: 'ME_MFE', expectedYear: 'I', expectedSem: 1, year_label: 'I', semester: 1 },
  { id: 'CL_1794910622', name: 'ME_MFE_II', expectedProg: 'ME_MFE', expectedYear: 'II', expectedSem: 3, year_label: 'II', semester: 3 }
];

productionClasses.forEach(c => {
  assert(isPGClass(c), `Class ${c.id} ("${c.name}") must be recognized as isPGClass`);
  const prog = getPGProgrammeByClass(c);
  assert(prog, `Class ${c.id} ("${c.name}") must map to a PG Programme`);
  assert.strictEqual(prog.code, c.expectedProg, `Class ${c.id} ("${c.name}") must map to ${c.expectedProg}`);

  const unit = mapClassToAcademicUnit(c);
  assert.strictEqual(unit.isPG, true, `Unit for ${c.id} must be isPG=true`);
  assert.strictEqual(unit.unitType, 'PG_PROGRAMME', `Unit type must be PG_PROGRAMME`);
  assert.strictEqual(unit.academicUnit.code, c.expectedProg, `Academic unit must match ${c.expectedProg}`);

  console.log(`  ✅ [PASS] Production Class [${c.id}] "${c.name}" -> ${prog.name} (${prog.code})`);
});

// 4. Strict UG Non-Contamination (Undergraduate Mechanical & All UG Depts)
console.log('\n📦 [4/5] Verifying Zero Contamination of UG Classes & Mechanical Engineering...');
const representativeUG = [
  { id: 'CL_MECH_IV', name: 'MECH - IV Year - VII Sem', department: 'Mechanical Engineering' },
  { id: 'CL_MECH_III', name: 'MECH - III Year - V Sem', department: 'Mechanical Engineering' },
  { id: 'CL006', name: 'MECH - II Year - III Sem', department: 'Mechanical Engineering' },
  { id: 'C_SH_MECH_1', name: 'I Year Mech', department: 'Science and Humanities' },
  { id: 'CL001', name: 'IT - II Year - III Sem', department: 'Information Technology' },
  { id: 'CL002', name: 'CSE - II Year - III Sem', department: 'Computer Science and Engineering' },
  { id: 'CL003', name: 'AI&DS - II Year - III Sem', department: 'Artificial Intelligence and Data Science' },
  { id: 'CL004', name: 'EEE - II Year - III Sem', department: 'Electrical and Electronics Engineering' },
  { id: 'CL005', name: 'ECE - II Year - III Sem', department: 'Electronics and Communication Engineering' },
  { id: 'CL007', name: 'CIVIL - II Year - III Sem', department: 'Civil Engineering' },
  { id: 'C_SH_CSE_A_1', name: 'I Year CSE A', department: 'Science and Humanities' },
  { id: 'C_SH_AIDS_1', name: 'I Year AI & DS', department: 'Science and Humanities' }
];

representativeUG.forEach(c => {
  assert.strictEqual(isPGClass(c), false, `UG class ${c.id} ("${c.name}") must NOT be recognized as PG`);
  const prog = getPGProgrammeByClass(c);
  assert.strictEqual(prog, null, `UG class ${c.id} ("${c.name}") must return null from getPGProgrammeByClass`);

  const unit = mapClassToAcademicUnit(c);
  assert.strictEqual(unit.isPG, false, `Unit for ${c.id} must be isPG=false`);
  assert.strictEqual(unit.unitType, 'UG_DEPARTMENT', `Unit type must be UG_DEPARTMENT`);

  console.log(`  ✅ [PASS] UG Class [${c.id}] "${c.name}" -> ${unit.academicUnit.name} (isPG=false)`);
});

// 5. Future Batch Support & Year Status Drill-Down
console.log('\n📦 [5/5] Verifying Future Batch & Year Drill-Down Support...');
// Test M.E. CSE Year II (which currently has 0 production classes)
const meCseYear2Status = getPGProgrammeYearStatus('ME_CSE', 'II', productionClasses);
assert.strictEqual(meCseYear2Status.hasActiveClasses, false, 'ME_CSE Year II must have 0 active classes');
assert.strictEqual(meCseYear2Status.isFutureBatch, true, 'ME_CSE Year II must be flagged as a future batch');
assert.strictEqual(meCseYear2Status.studentCount, 0, 'ME_CSE Year II student count must be 0 (no fake numbers)');
console.log('  ✅ ME_CSE Year II correctly flagged as future batch (0 active classes, 0 students)');

// Test M.E. Structural Year I & II (both active)
const meSeYear1Status = getPGProgrammeYearStatus('ME_SE', 'I', productionClasses);
assert.strictEqual(meSeYear1Status.hasActiveClasses, true, 'ME_SE Year I has active class');
assert.strictEqual(meSeYear1Status.classes.length, 1, 'ME_SE Year I has 1 class');
assert.strictEqual(meSeYear1Status.classes[0].name, 'ME_SE_1', 'ME_SE Year I class is ME_SE_1');
console.log('  ✅ ME_SE Year I active class resolved: ME_SE_1');

const meSeYear2Status = getPGProgrammeYearStatus('ME_SE', 'II', productionClasses);
assert.strictEqual(meSeYear2Status.hasActiveClasses, true, 'ME_SE Year II has active class');
assert.strictEqual(meSeYear2Status.classes.length, 1, 'ME_SE Year II has 1 class');
assert.strictEqual(meSeYear2Status.classes[0].name, 'ME_SE_II', 'ME_SE Year II class is ME_SE_II');
console.log('  ✅ ME_SE Year II active class resolved: ME_SE_II');

// 6. Token-Boundary Regression Matrix (Canonical & Non-Canonical Class IDs)
console.log('\n📦 [6/6] Verifying Explicit Alphanumeric Token Boundaries (Canonical & Non-Canonical IDs)...');
const tokenBoundaryCases = [
  { name: 'ME- I CSE', canonicalId: 'CL_1794306342', expectedCode: 'ME_CSE' },
  { name: 'ME_SE_1', canonicalId: 'CL_1794909933', expectedCode: 'ME_SE' },
  { name: 'ME_SE_II', canonicalId: 'CL_1794909988', expectedCode: 'ME_SE' },
  { name: 'ME _ EST_I', canonicalId: 'CL_1794909437', expectedCode: 'ME_EST' },
  { name: 'ME- I MFE', canonicalId: 'CL_1794910479', expectedCode: 'ME_MFE' },
  { name: 'Mechanical Engineering', canonicalId: 'CL_MECH_UG', expectedCode: null }
];

for (const tc of tokenBoundaryCases) {
  for (const id of [tc.canonicalId, 'NON_CANONICAL_ID']) {
    const cls = { id, name: tc.name };
    const matched = getPGProgrammeByClass(cls);
    const actualCode = matched ? matched.code : null;
    assert.strictEqual(
      actualCode,
      tc.expectedCode,
      `Class (${id}, "${tc.name}") must resolve to ${tc.expectedCode}, got ${actualCode}`
    );
    assert.strictEqual(
      isPGClass(cls),
      tc.expectedCode !== null,
      `isPGClass(${id}, "${tc.name}") must be ${tc.expectedCode !== null}`
    );
  }
  console.log(`  ✅ [PASS] "${tc.name}" -> ${tc.expectedCode ?? 'Not PG'} (canonical & non-canonical IDs)`);
}

// Explicit non-collision check: "ME- I CSE" must never match SE
const cseCanonical = getPGProgrammeByClass({ id: 'CL_1794306342', name: 'ME- I CSE' });
const cseNonCanonical = getPGProgrammeByClass({ id: 'NON_CANONICAL_ID', name: 'ME- I CSE' });
assert.notStrictEqual(cseCanonical?.code, 'ME_SE', 'ME- I CSE (canonical) must NEVER match ME_SE');
assert.notStrictEqual(cseNonCanonical?.code, 'ME_SE', 'ME- I CSE (non-canonical) must NEVER match ME_SE');
console.log('  ✅ [PASS] "ME- I CSE" does NOT collide with Structural Engineering (ME_SE)');

console.log('\n======================================================');
console.log('📊 ALL 12 ACADEMIC UNITS & PG TESTS PASSED WITH 100% ACCURACY');
console.log('======================================================');
process.exit(0);
