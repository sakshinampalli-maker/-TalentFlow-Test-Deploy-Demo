import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ConflictError,
  ValidationError,
  computeDashboardMetrics,
  computeSkillMatch,
  escapeCsvCell,
  normalizeSkillList,
  serializeCandidatesCsv,
  validateApplicationPayload,
  validateInterviewPayload,
  validateJobPayload,
  validateNotePayload,
  validateScorecardPayload,
  validateStageTransition,
} from '../src/server/domain.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const seedData = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../src/data/seed.json'), 'utf8')
);

test('normalizeSkillList deduplicates case-insensitively and trims entries', () => {
  const result = normalizeSkillList('JavaScript, typescript, javascript, , Testing ');
  assert.deepEqual(result, ['JavaScript', 'typescript', 'Testing']);
});

test('computeSkillMatch calculates transparent deterministic keyword overlap', () => {
  const match = computeSkillMatch(
    ['javascript', 'Testing', 'Node.js'],
    ['JavaScript', 'TypeScript', 'Testing', 'Accessibility']
  );
  assert.equal(match.score, 50);
  assert.deepEqual(match.matched, ['JavaScript', 'Testing']);
  assert.deepEqual(match.missing, ['TypeScript', 'Accessibility']);
  assert.equal(match.method, 'deterministic_keyword_overlap');
});

test('computeSkillMatch handles empty required skills safely', () => {
  const match = computeSkillMatch(['JavaScript'], []);
  assert.equal(match.score, 0);
  assert.deepEqual(match.matched, []);
  assert.deepEqual(match.missing, []);
});

test('validateStageTransition allows valid progressions and blocks invalid jumps', () => {
  assert.doesNotThrow(() => validateStageTransition('applied', 'screening'));
  assert.doesNotThrow(() => validateStageTransition('offer', 'hired'));
  assert.doesNotThrow(() => validateStageTransition('rejected', 'screening'));

  assert.throws(() => validateStageTransition('applied', 'hired'), ConflictError);
  assert.throws(() => validateStageTransition('rejected', 'hired'), ConflictError);
  assert.throws(() => validateStageTransition('screening', 'screening'), ConflictError);
  assert.throws(() => validateStageTransition('applied', 'ghosted'), ValidationError);
});

test('validateJobPayload enforces required fields and salary ordering', () => {
  const valid = validateJobPayload({
    title: 'Staff QA Engineer',
    department: 'Engineering',
    location: 'Remote',
    workMode: 'Remote',
    employmentType: 'Full-time',
    hiringManager: 'Taylor Kim (Simulated)',
    salaryMin: 110000,
    salaryMax: 140000,
    targetHires: 2,
    skills: 'Testing, Node.js, Accessibility',
    description: 'Build reliable automated release checks and testing standards across demo services.',
  });
  assert.equal(valid.status, 'open');
  assert.equal(valid.currency, 'USD');
  assert.deepEqual(valid.skills, ['Testing', 'Node.js', 'Accessibility']);

  assert.throws(
    () =>
      validateJobPayload({
        title: 'No',
        department: 'UnknownDept',
        location: '',
        workMode: 'Mars',
        employmentType: 'Gig',
        salaryMin: 150000,
        salaryMax: 100000,
        targetHires: 0,
        skills: '',
        description: 'Too short',
      }),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.ok(err.fields.title);
      assert.ok(err.fields.department);
      assert.ok(err.fields.salaryMax);
      assert.ok(err.fields.skills);
      return true;
    }
  );
});

test('validateApplicationPayload enforces synthetic acknowledgment and email format', () => {
  assert.throws(
    () =>
      validateApplicationPayload({
        jobId: 'JOB-101',
        fullName: 'Test Candidate',
        email: 'bad-email',
        location: 'Remote',
        yearsExperience: 3,
        skills: 'JavaScript',
        syntheticAck: false,
      }),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.ok(err.fields.email);
      assert.ok(err.fields.syntheticAck);
      return true;
    }
  );

  const ok = validateApplicationPayload({
    jobId: 'JOB-101',
    fullName: 'Jordan\u0007 Rivera',
    email: 'JORDAN@EXAMPLE.TEST',
    location: 'Remote',
    yearsExperience: 4.5,
    skills: 'JavaScript, Testing',
    syntheticAck: true,
  });
  assert.equal(ok.fullName, 'Jordan Rivera');
  assert.equal(ok.email, 'jordan@example.test');
});

test('validateInterviewPayload rejects past dates and accepts future UTC timestamps', () => {
  const fixedNow = new Date('2026-12-19T12:00:00.000Z');
  assert.throws(
    () =>
      validateInterviewPayload(
        {
          scheduledFor: '2026-12-18T12:00:00.000Z',
          durationMinutes: 45,
          interviewer: 'Asha Nair (Simulated)',
          format: 'Video (Simulated)',
        },
        { now: fixedNow }
      ),
    (err) => err instanceof ValidationError && Boolean(err.fields.scheduledFor)
  );

  const valid = validateInterviewPayload(
    {
      scheduledFor: '2026-12-22T15:00:00.000Z',
      durationMinutes: 60,
      interviewer: 'Asha Nair (Simulated)',
      format: 'Video (Simulated)',
      note: 'Architecture review',
    },
    { now: fixedNow }
  );
  assert.equal(valid.durationMinutes, 60);
});

test('validateScorecardPayload and validateNotePayload check bounds', () => {
  assert.deepEqual(validateScorecardPayload({ technical: 5, communication: 4, roleFit: 3 }), {
    technical: 5,
    communication: 4,
    roleFit: 3,
  });
  assert.throws(() => validateScorecardPayload({ technical: 6, communication: 0, roleFit: 2.5 }), ValidationError);
  assert.throws(() => validateNotePayload({ author: 'A', content: 'hi' }), ValidationError);
});

test('escapeCsvCell neutralizes formula injection and escapes quotes', () => {
  assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(escapeCsvCell('-100'), "'-100");
  assert.equal(escapeCsvCell('@malicious'), "'@malicious");
  assert.equal(escapeCsvCell('Bengaluru, IN'), '"Bengaluru, IN"');
  assert.equal(escapeCsvCell('Plain Value'), 'Plain Value');
});

test('serializeCandidatesCsv includes headers and defends injected names', () => {
  const modified = JSON.parse(JSON.stringify(seedData));
  modified.candidates[0].fullName = '=HYPERLINK("bad")';
  const csv = serializeCandidatesCsv(modified);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0].startsWith('Candidate ID,Full Name,'), true);
  assert.equal(lines.length, modified.candidates.length + 1);
  assert.match(lines[1], /"'=HYPERLINK\(""bad""\)"/);
});

test('computeDashboardMetrics aggregates totals and 6 funnel stages accurately', () => {
  const metrics = computeDashboardMetrics(seedData, new Date('2026-12-19T12:00:00.000Z'));
  assert.equal(metrics.totals.openRoles, 5);
  assert.equal(metrics.totals.pausedRoles, 1);
  assert.equal(metrics.totals.totalCandidates, 12);
  assert.equal(metrics.totals.hired, 1);
  assert.equal(metrics.funnel.length, 6);
  const sumCounts = metrics.funnel.reduce((acc, s) => acc + s.count, 0);
  assert.equal(sumCounts, metrics.totals.totalCandidates);
});
