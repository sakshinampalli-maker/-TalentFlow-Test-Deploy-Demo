export const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected'];
export const ACTIVE_STAGES = ['applied', 'screening', 'interview', 'offer'];
export const JOB_STATUSES = ['open', 'paused', 'closed'];
export const WORK_MODES = ['Remote', 'Hybrid', 'Onsite'];
export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
export const INTERVIEW_FORMATS = ['Video (Simulated)', 'Panel (Simulated)', 'Phone Screen (Simulated)', 'Onsite (Simulated)'];
export const INTERVIEW_STATUSES = ['scheduled', 'completed', 'cancelled'];
export const DEPARTMENTS = ['Engineering', 'Design', 'Product', 'People Ops', 'Data', 'Operations', 'Customer Success'];

export const STAGE_LABELS = {
  applied: 'Applied',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  hired: 'Hired',
  rejected: 'Rejected',
};

/**
 * Valid workflow stage transitions.
 * Prevents accidental skips such as moving a Rejected candidate directly to Hired.
 */
export const ALLOWED_TRANSITIONS = {
  applied: ['screening', 'interview', 'rejected'],
  screening: ['applied', 'interview', 'offer', 'rejected'],
  interview: ['screening', 'offer', 'rejected'],
  offer: ['interview', 'hired', 'rejected'],
  hired: ['offer'],
  rejected: ['screening'],
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

export class ValidationError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = 'ValidationError';
    this.code = 'VALIDATION_ERROR';
    this.status = 400;
    this.fields = fields;
  }
}

export class ConflictError extends Error {
  constructor(message, code = 'CONFLICT') {
    super(message);
    this.name = 'ConflictError';
    this.code = code;
    this.status = 409;
  }
}

export class NotFoundError extends Error {
  constructor(message, code = 'NOT_FOUND') {
    super(message);
    this.name = 'NotFoundError';
    this.code = code;
    this.status = 404;
  }
}

export function cleanString(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function normalizeSkillList(input, maxItems = 15) {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];

  const seen = new Set();
  const skills = [];
  for (const raw of rawList) {
    const skill = cleanString(String(raw ?? ''), 40);
    if (!skill) continue;
    const key = skill.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push(skill);
    if (skills.length >= maxItems) break;
  }
  return skills;
}

export function computeSkillMatch(candidateSkills = [], jobSkills = []) {
  const normalizedJob = normalizeSkillList(jobSkills, 30);
  const candidateMap = new Map();
  for (const skill of normalizeSkillList(candidateSkills, 30)) {
    candidateMap.set(skill.toLowerCase(), skill);
  }

  if (normalizedJob.length === 0) {
    return { score: 0, matched: [], missing: [], method: 'deterministic_keyword_overlap' };
  }

  const matched = [];
  const missing = [];
  for (const required of normalizedJob) {
    if (candidateMap.has(required.toLowerCase())) {
      matched.push(required);
    } else {
      missing.push(required);
    }
  }

  const score = Math.round((matched.length / normalizedJob.length) * 100);
  return {
    score,
    matched,
    missing,
    method: 'deterministic_keyword_overlap',
  };
}

export function validateStageTransition(fromStage, toStage) {
  if (!STAGES.includes(toStage)) {
    throw new ValidationError('Invalid target stage.', { stage: `Must be one of: ${STAGES.join(', ')}` });
  }
  if (fromStage === toStage) {
    throw new ConflictError(`Candidate is already in stage "${STAGE_LABELS[fromStage]}".`, 'NO_STAGE_CHANGE');
  }
  const allowed = ALLOWED_TRANSITIONS[fromStage] || [];
  if (!allowed.includes(toStage)) {
    throw new ConflictError(
      `Transition from "${STAGE_LABELS[fromStage]}" to "${STAGE_LABELS[toStage]}" is not allowed. Allowed next stages: ${allowed.map((s) => STAGE_LABELS[s]).join(', ')}.`,
      'INVALID_STAGE_TRANSITION'
    );
  }
}

export function validateJobPayload(payload, { partial = false } = {}) {
  const fields = {};
  const out = {};

  if (!partial || payload.title !== undefined) {
    const title = cleanString(payload.title, 100);
    if (title.length < 3) fields.title = 'Title must be at least 3 characters.';
    else out.title = title;
  }

  if (!partial || payload.department !== undefined) {
    const department = cleanString(payload.department, 50);
    if (!DEPARTMENTS.includes(department)) {
      fields.department = `Choose a valid department: ${DEPARTMENTS.join(', ')}.`;
    } else {
      out.department = department;
    }
  }

  if (!partial || payload.location !== undefined) {
    const location = cleanString(payload.location, 80);
    if (location.length < 2) fields.location = 'Location is required.';
    else out.location = location;
  }

  if (!partial || payload.workMode !== undefined) {
    const workMode = cleanString(payload.workMode, 20);
    if (!WORK_MODES.includes(workMode)) {
      fields.workMode = `Work mode must be one of: ${WORK_MODES.join(', ')}.`;
    } else {
      out.workMode = workMode;
    }
  }

  if (!partial || payload.employmentType !== undefined) {
    const employmentType = cleanString(payload.employmentType, 25);
    if (!EMPLOYMENT_TYPES.includes(employmentType)) {
      fields.employmentType = `Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`;
    } else {
      out.employmentType = employmentType;
    }
  }

  if (!partial || payload.status !== undefined) {
    const status = payload.status === undefined && !partial ? 'open' : cleanString(payload.status, 20).toLowerCase();
    if (!JOB_STATUSES.includes(status)) {
      fields.status = `Status must be one of: ${JOB_STATUSES.join(', ')}.`;
    } else {
      out.status = status;
    }
  }

  if (!partial || payload.hiringManager !== undefined) {
    const hiringManager = cleanString(payload.hiringManager || 'Talent Team (Simulated)', 80);
    if (hiringManager.length < 2) fields.hiringManager = 'Hiring manager name is required.';
    else out.hiringManager = hiringManager;
  }

  if (!partial || payload.salaryMin !== undefined || payload.salaryMax !== undefined) {
    const min = Number(payload.salaryMin);
    const max = Number(payload.salaryMax);
    if (!Number.isFinite(min) || min < 10000 || min > 1000000) {
      fields.salaryMin = 'Minimum salary must be between 10,000 and 1,000,000.';
    }
    if (!Number.isFinite(max) || max < 10000 || max > 1000000) {
      fields.salaryMax = 'Maximum salary must be between 10,000 and 1,000,000.';
    }
    if (!fields.salaryMin && !fields.salaryMax && max < min) {
      fields.salaryMax = 'Maximum salary must be greater than or equal to minimum salary.';
    }
    if (!fields.salaryMin && !fields.salaryMax) {
      out.salaryMin = Math.round(min);
      out.salaryMax = Math.round(max);
      out.currency = 'USD';
    }
  }

  if (!partial || payload.targetHires !== undefined) {
    const targetHires = payload.targetHires === undefined && !partial ? 1 : Number(payload.targetHires);
    if (!Number.isInteger(targetHires) || targetHires < 1 || targetHires > 50) {
      fields.targetHires = 'Target hires must be an integer between 1 and 50.';
    } else {
      out.targetHires = targetHires;
    }
  }

  if (!partial || payload.skills !== undefined) {
    const skills = normalizeSkillList(payload.skills, 12);
    if (skills.length === 0) fields.skills = 'Provide at least one required skill.';
    else out.skills = skills;
  }

  if (!partial || payload.description !== undefined) {
    const description = cleanString(payload.description, 1200);
    if (description.length < 15) fields.description = 'Description must be at least 15 characters.';
    else out.description = description;
  }

  if (Object.keys(fields).length > 0) {
    throw new ValidationError('Please fix the highlighted job fields.', fields);
  }
  return out;
}

export function validateApplicationPayload(payload) {
  const fields = {};
  const jobId = cleanString(payload.jobId, 20);
  const fullName = cleanString(payload.fullName, 80);
  const email = cleanString(payload.email, 120).toLowerCase();
  const location = cleanString(payload.location, 80);
  const source = cleanString(payload.source || 'Careers Portal', 40) || 'Careers Portal';
  const summary = cleanString(payload.summary || '', 800);
  const yearsExperience = Number(payload.yearsExperience);
  const skills = normalizeSkillList(payload.skills, 15);
  const syntheticAck = payload.syntheticAck === true;

  if (!/^JOB-\d+$/.test(jobId)) fields.jobId = 'Select a valid open role.';
  if (fullName.length < 2) fields.fullName = 'Full name must be at least 2 characters.';
  if (!EMAIL_RE.test(email)) fields.email = 'Provide a valid email address (e.g., name@example.test).';
  if (location.length < 2) fields.location = 'Location is required.';
  if (!Number.isFinite(yearsExperience) || yearsExperience < 0 || yearsExperience > 60) {
    fields.yearsExperience = 'Years of experience must be between 0 and 60.';
  }
  if (skills.length === 0) fields.skills = 'List at least one skill (comma-separated).';
  if (!syntheticAck) {
    fields.syntheticAck = 'Please confirm this submission uses synthetic demo data only.';
  }

  if (Object.keys(fields).length > 0) {
    throw new ValidationError('Please fix the highlighted application fields.', fields);
  }

  return {
    jobId,
    fullName,
    email,
    location,
    source,
    summary: summary || 'Synthetic candidate submission created via the simulated Careers Portal.',
    yearsExperience: Math.round(yearsExperience * 10) / 10,
    skills,
  };
}

export function validateInterviewPayload(payload, { now = new Date() } = {}) {
  const fields = {};
  const scheduledFor = cleanString(payload.scheduledFor, 40);
  const durationMinutes = Number(payload.durationMinutes);
  const interviewer = cleanString(payload.interviewer, 80);
  const format = cleanString(payload.format, 40);
  const note = cleanString(payload.note || '', 400);

  if (!ISO_DATE_RE.test(scheduledFor)) {
    fields.scheduledFor = 'Scheduled date/time must be a valid ISO UTC timestamp.';
  } else {
    const dt = new Date(scheduledFor);
    if (Number.isNaN(dt.getTime())) {
      fields.scheduledFor = 'Scheduled date/time is invalid.';
    } else if (dt.getTime() < now.getTime() - 60_000) {
      fields.scheduledFor = 'Interview time must be in the future.';
    }
  }

  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) {
    fields.durationMinutes = 'Duration must be between 15 and 180 minutes.';
  }
  if (interviewer.length < 2) {
    fields.interviewer = 'Interviewer name is required.';
  }
  if (!INTERVIEW_FORMATS.includes(format)) {
    fields.format = `Format must be one of: ${INTERVIEW_FORMATS.join(', ')}.`;
  }

  if (Object.keys(fields).length > 0) {
    throw new ValidationError('Please fix the highlighted interview fields.', fields);
  }

  return {
    scheduledFor: new Date(scheduledFor).toISOString(),
    durationMinutes,
    interviewer,
    format,
    note,
  };
}

export function validateScorecardPayload(payload) {
  const fields = {};
  const scores = {};
  for (const key of ['technical', 'communication', 'roleFit']) {
    const val = Number(payload[key]);
    if (!Number.isInteger(val) || val < 1 || val > 5) {
      fields[key] = 'Rating must be an integer from 1 to 5.';
    } else {
      scores[key] = val;
    }
  }
  if (Object.keys(fields).length > 0) {
    throw new ValidationError('Ratings must each be between 1 and 5.', fields);
  }
  return scores;
}

export function validateNotePayload(payload) {
  const fields = {};
  const author = cleanString(payload.author || 'Recruiter (Simulated)', 80);
  const content = cleanString(payload.content, 600);
  if (author.length < 2) fields.author = 'Author name is required.';
  if (content.length < 3) fields.content = 'Note must be at least 3 characters.';
  if (Object.keys(fields).length > 0) {
    throw new ValidationError('Please fix the highlighted note fields.', fields);
  }
  return { author, content };
}

export function computeDashboardMetrics(state, now = new Date()) {
  const openJobs = state.jobs.filter((j) => j.status === 'open').length;
  const pausedJobs = state.jobs.filter((j) => j.status === 'paused').length;
  const closedJobs = state.jobs.filter((j) => j.status === 'closed').length;

  const stageCounts = Object.fromEntries(STAGES.map((stage) => [stage, 0]));
  const jobCounts = new Map();
  let totalVelocityDays = 0;
  let velocitySamples = 0;

  for (const candidate of state.candidates) {
    stageCounts[candidate.stage] = (stageCounts[candidate.stage] || 0) + 1;
    jobCounts.set(candidate.jobId, (jobCounts.get(candidate.jobId) || 0) + 1);
    const applied = Date.parse(candidate.appliedAt);
    const updated = Date.parse(candidate.stageUpdatedAt);
    if (Number.isFinite(applied) && Number.isFinite(updated) && updated >= applied && candidate.stage !== 'applied') {
      totalVelocityDays += (updated - applied) / 86_400_000;
      velocitySamples += 1;
    }
  }

  const activeCandidates = ACTIVE_STAGES.reduce((acc, s) => acc + (stageCounts[s] || 0), 0);
  const scheduledInterviews = state.interviews.filter(
    (iv) => iv.status === 'scheduled' && Date.parse(iv.scheduledFor) >= now.getTime() - 3_600_000
  ).length;

  const totalApplicants = state.candidates.length;
  const funnel = STAGES.map((stage) => ({
    stage,
    label: STAGE_LABELS[stage],
    count: stageCounts[stage] || 0,
    percent: totalApplicants > 0 ? Math.round(((stageCounts[stage] || 0) / totalApplicants) * 100) : 0,
  }));

  const deptMap = new Map();
  for (const job of state.jobs) {
    const entry = deptMap.get(job.department) || { department: job.department, openRoles: 0, totalRoles: 0, candidates: 0 };
    entry.totalRoles += 1;
    if (job.status === 'open') entry.openRoles += 1;
    entry.candidates += jobCounts.get(job.id) || 0;
    deptMap.set(job.department, entry);
  }

  const upcomingInterviews = state.interviews
    .filter((iv) => iv.status === 'scheduled')
    .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))
    .slice(0, 6)
    .map((iv) => {
      const candidate = state.candidates.find((c) => c.id === iv.candidateId);
      const job = state.jobs.find((j) => j.id === iv.jobId);
      return {
        ...iv,
        candidateName: candidate ? candidate.fullName : iv.candidateId,
        jobTitle: job ? job.title : iv.jobId,
      };
    });

  return {
    totals: {
      openRoles: openJobs,
      pausedRoles: pausedJobs,
      closedRoles: closedJobs,
      totalCandidates: totalApplicants,
      activeCandidates,
      interviewsScheduled: scheduledInterviews,
      offersExtended: stageCounts.offer || 0,
      hired: stageCounts.hired || 0,
      avgStageVelocityDays: velocitySamples > 0 ? Math.round((totalVelocityDays / velocitySamples) * 10) / 10 : 0,
    },
    funnel,
    departments: Array.from(deptMap.values()).sort((a, b) => b.candidates - a.candidates),
    upcomingInterviews,
    recentActivity: state.activity.slice(0, 12),
  };
}

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection defense)
 * and properly quotes RFC 4180 CSV fields.
 */
export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeCandidatesCsv(state) {
  const jobMap = new Map(state.jobs.map((j) => [j.id, j]));
  const headers = [
    'Candidate ID',
    'Full Name',
    'Email (Synthetic)',
    'Role ID',
    'Role Title',
    'Department',
    'Stage',
    'Skill Match %',
    'Years Experience',
    'Source',
    'Location',
    'Skills',
    'Avg Score',
    'Applied At',
    'Stage Updated At',
  ];

  const rows = [headers.map(escapeCsvCell).join(',')];
  for (const candidate of state.candidates) {
    const job = jobMap.get(candidate.jobId);
    const match = job ? computeSkillMatch(candidate.skills, job.skills).score : 0;
    const avgScore = candidate.scores
      ? ((candidate.scores.technical + candidate.scores.communication + candidate.scores.roleFit) / 3).toFixed(2)
      : '';
    const cells = [
      candidate.id,
      candidate.fullName,
      candidate.email,
      candidate.jobId,
      job ? job.title : 'Unknown',
      job ? job.department : 'Unknown',
      STAGE_LABELS[candidate.stage] || candidate.stage,
      match,
      candidate.yearsExperience,
      candidate.source,
      candidate.location,
      candidate.skills.join('; '),
      avgScore,
      candidate.appliedAt,
      candidate.stageUpdatedAt,
    ];
    rows.push(cells.map(escapeCsvCell).join(','));
  }

  return `${rows.join('\r\n')}\r\n`;
}
