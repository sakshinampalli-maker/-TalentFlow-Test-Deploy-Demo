const STORAGE_KEY = 'talentflow_recruitment_portal_demo_state_v1';

const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected'];
const ACTIVE_STAGES = ['applied', 'screening', 'interview', 'offer'];
const JOB_STATUSES = ['open', 'paused', 'closed'];
const WORK_MODES = ['Remote', 'Hybrid', 'Onsite'];
const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'];
const INTERVIEW_FORMATS = ['Video (Simulated)', 'Panel (Simulated)', 'Phone Screen (Simulated)', 'Onsite (Simulated)'];
const DEPARTMENTS = ['Engineering', 'Design', 'Product', 'People Ops', 'Data', 'Operations', 'Customer Success'];

const STAGE_LABELS = {
  applied: 'Applied',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  hired: 'Hired',
  rejected: 'Rejected',
};

const ALLOWED_TRANSITIONS = {
  applied: ['screening', 'interview', 'rejected'],
  screening: ['applied', 'interview', 'offer', 'rejected'],
  interview: ['screening', 'offer', 'rejected'],
  offer: ['interview', 'hired', 'rejected'],
  hired: ['offer'],
  rejected: ['screening'],
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

function createApiError(status, code, message, fields = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.fields = fields;
  return err;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function cleanString(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function normalizeSkillList(input, maxItems = 15) {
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

function computeSkillMatch(candidateSkills = [], jobSkills = []) {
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
    if (candidateMap.has(required.toLowerCase())) matched.push(required);
    else missing.push(required);
  }
  return {
    score: Math.round((matched.length / normalizedJob.length) * 100),
    matched,
    missing,
    method: 'deterministic_keyword_overlap',
  };
}

function validateStageTransition(fromStage, toStage) {
  if (!STAGES.includes(toStage)) {
    throw createApiError(400, 'VALIDATION_ERROR', 'Invalid target stage.', {
      stage: `Must be one of: ${STAGES.join(', ')}`,
    });
  }
  if (fromStage === toStage) {
    throw createApiError(409, 'NO_STAGE_CHANGE', `Candidate is already in stage "${STAGE_LABELS[fromStage]}".`);
  }
  const allowed = ALLOWED_TRANSITIONS[fromStage] || [];
  if (!allowed.includes(toStage)) {
    throw createApiError(
      409,
      'INVALID_STAGE_TRANSITION',
      `Transition from "${STAGE_LABELS[fromStage]}" to "${STAGE_LABELS[toStage]}" is not allowed. Allowed next stages: ${allowed.map((s) => STAGE_LABELS[s]).join(', ')}.`
    );
  }
}

function validateJobPayload(payload, { partial = false } = {}) {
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
    } else out.department = department;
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
    } else out.workMode = workMode;
  }
  if (!partial || payload.employmentType !== undefined) {
    const employmentType = cleanString(payload.employmentType, 25);
    if (!EMPLOYMENT_TYPES.includes(employmentType)) {
      fields.employmentType = `Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`;
    } else out.employmentType = employmentType;
  }
  if (!partial || payload.status !== undefined) {
    const status = payload.status === undefined && !partial ? 'open' : cleanString(payload.status, 20).toLowerCase();
    if (!JOB_STATUSES.includes(status)) {
      fields.status = `Status must be one of: ${JOB_STATUSES.join(', ')}.`;
    } else out.status = status;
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
    } else out.targetHires = targetHires;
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
    throw createApiError(400, 'VALIDATION_ERROR', 'Please fix the highlighted job fields.', fields);
  }
  return out;
}

function validateApplicationPayload(payload) {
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
    throw createApiError(400, 'VALIDATION_ERROR', 'Please fix the highlighted application fields.', fields);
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

function validateInterviewPayload(payload, now) {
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
    if (Number.isNaN(dt.getTime())) fields.scheduledFor = 'Scheduled date/time is invalid.';
    else if (dt.getTime() < now.getTime() - 60_000) fields.scheduledFor = 'Interview time must be in the future.';
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) {
    fields.durationMinutes = 'Duration must be between 15 and 180 minutes.';
  }
  if (interviewer.length < 2) fields.interviewer = 'Interviewer name is required.';
  if (!INTERVIEW_FORMATS.includes(format)) {
    fields.format = `Format must be one of: ${INTERVIEW_FORMATS.join(', ')}.`;
  }

  if (Object.keys(fields).length > 0) {
    throw createApiError(400, 'VALIDATION_ERROR', 'Please fix the highlighted interview fields.', fields);
  }

  return {
    scheduledFor: new Date(scheduledFor).toISOString(),
    durationMinutes,
    interviewer,
    format,
    note,
  };
}

function validateScorecardPayload(payload) {
  const fields = {};
  const scores = {};
  for (const key of ['technical', 'communication', 'roleFit']) {
    const val = Number(payload[key]);
    if (!Number.isInteger(val) || val < 1 || val > 5) {
      fields[key] = 'Rating must be an integer from 1 to 5.';
    } else scores[key] = val;
  }
  if (Object.keys(fields).length > 0) {
    throw createApiError(400, 'VALIDATION_ERROR', 'Ratings must each be between 1 and 5.', fields);
  }
  return scores;
}

function validateNotePayload(payload) {
  const fields = {};
  const author = cleanString(payload.author || 'Recruiter (Simulated)', 80);
  const content = cleanString(payload.content, 600);
  if (author.length < 2) fields.author = 'Author name is required.';
  if (content.length < 3) fields.content = 'Note must be at least 3 characters.';
  if (Object.keys(fields).length > 0) {
    throw createApiError(400, 'VALIDATION_ERROR', 'Please fix the highlighted note fields.', fields);
  }
  return { author, content };
}

function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function serializeCandidatesCsv(state) {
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
    rows.push(
      [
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
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `${rows.join('\r\n')}\r\n`;
}

function computeDashboardMetrics(state, now) {
  const openJobs = state.jobs.filter((j) => j.status === 'open').length;
  const pausedJobs = state.jobs.filter((j) => j.status === 'paused').length;
  const closedJobs = state.jobs.filter((j) => j.status === 'closed').length;

  const stageCounts = Object.fromEntries(STAGES.map((s) => [s, 0]));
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

function enrichCandidate(candidate, state) {
  const job = state.jobs.find((j) => j.id === candidate.jobId) || null;
  const skillMatch = job
    ? computeSkillMatch(candidate.skills, job.skills)
    : { score: 0, matched: [], missing: [], method: 'deterministic_keyword_overlap' };
  const interviews = state.interviews
    .filter((iv) => iv.candidateId === candidate.id)
    .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor));
  const nextInterview = interviews.find((iv) => iv.status === 'scheduled') || null;
  const noteCount = state.notes.filter((n) => n.candidateId === candidate.id).length;

  return {
    ...candidate,
    jobTitle: job ? job.title : 'Removed Role',
    department: job ? job.department : 'Unknown',
    jobStatus: job ? job.status : 'closed',
    skillMatch,
    nextInterview,
    noteCount,
    allowedNextStages: ALLOWED_TRANSITIONS[candidate.stage] || [],
  };
}

function isValidState(parsed) {
  return (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray(parsed.jobs) &&
    Array.isArray(parsed.candidates) &&
    Array.isArray(parsed.interviews) &&
    Array.isArray(parsed.notes) &&
    Array.isArray(parsed.activity) &&
    parsed.counters &&
    typeof parsed.counters === 'object'
  );
}

/**
 * Browser-side static API adapter backed by ./data/seed.json and localStorage.
 * Used automatically when hosted on static platforms such as GitHub Pages.
 */
export function createLocalApiAdapter({
  seedUrl = new URL('./data/seed.json', import.meta.url).href,
  storageKey = STORAGE_KEY,
  storage = typeof globalThis !== 'undefined' && 'localStorage' in globalThis ? globalThis.localStorage : null,
  fetchFn = typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
  now = () => new Date(),
} = {}) {
  const startedAt = now().toISOString();
  let seedTemplate = null;
  let memoryState = null;
  let storageMode = storage ? 'browser-localStorage' : 'in-memory';
  let lastSavedAt = startedAt;

  async function loadSeedTemplate() {
    if (seedTemplate) return seedTemplate;
    if (!fetchFn) {
      throw createApiError(500, 'SEED_UNAVAILABLE', 'Fetch API is unavailable to load synthetic seed data.');
    }
    const res = await fetchFn(seedUrl, { cache: 'no-cache' });
    if (!res.ok) {
      throw createApiError(res.status, 'SEED_LOAD_FAILED', `Could not load synthetic seed data from ${seedUrl} (${res.status}).`);
    }
    const parsed = await res.json();
    if (!isValidState(parsed)) {
      throw createApiError(500, 'INVALID_SEED', 'Synthetic seed dataset has an unexpected structure.');
    }
    seedTemplate = parsed;
    return seedTemplate;
  }

  function persistState(nextState) {
    lastSavedAt = now().toISOString();
    memoryState = nextState;
    if (!storage) {
      storageMode = 'in-memory';
      return;
    }
    try {
      storage.setItem(storageKey, JSON.stringify(nextState));
      storageMode = 'browser-localStorage';
    } catch {
      storageMode = 'in-memory';
    }
  }

  async function ensureState() {
    if (memoryState) return memoryState;
    const seed = await loadSeedTemplate();

    if (storage) {
      try {
        const raw = storage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (isValidState(parsed)) {
            memoryState = parsed;
            storageMode = 'browser-localStorage';
            return memoryState;
          }
        }
      } catch {
        // Recover cleanly from corrupted or restricted localStorage.
      }
    }

    const fresh = clone(seed);
    persistState(fresh);
    return memoryState;
  }

  function nextId(state, key, prefix) {
    const current = Number(state.counters[key] || 1);
    state.counters[key] = current + 1;
    return `${prefix}-${current}`;
  }

  function recordActivity(state, type, entityId, message, timestamp = now().toISOString()) {
    const entry = {
      id: nextId(state, 'activity', 'ACT'),
      type,
      entityId,
      message,
      timestamp,
    };
    state.activity.unshift(entry);
    if (state.activity.length > 150) state.activity = state.activity.slice(0, 150);
    return entry;
  }

  async function mutate(fn) {
    const current = await ensureState();
    const draft = clone(current);
    const result = fn(draft);
    persistState(draft);
    return result;
  }

  async function request(rawPath, options = {}) {
    const qIndex = rawPath.indexOf('?');
    const pathname = qIndex >= 0 ? rawPath.slice(0, qIndex) : rawPath;
    const searchParams = new URLSearchParams(qIndex >= 0 ? rawPath.slice(qIndex + 1) : '');
    const method = String(options.method || 'GET').toUpperCase();
    const body = options.body && typeof options.body === 'object' ? options.body : {};
    const headers = options.headers || {};

    const state = await ensureState();

    if (pathname === '/api/health' && method === 'GET') {
      return {
        status: 'ok',
        service: 'talentflow-recruitment-portal-demo',
        version: state.meta?.version || '1.0.0',
        synthetic: true,
        staticFallback: true,
        startedAt,
        uptimeSeconds: Math.max(0, Math.round((now().getTime() - Date.parse(startedAt)) / 1000)),
        enableDemoReset: true,
        store: {
          mode: storageMode,
          storageHealthy: true,
          lastSavedAt,
          counts: {
            jobs: state.jobs.length,
            candidates: state.candidates.length,
            interviews: state.interviews.length,
            notes: state.notes.length,
            activity: state.activity.length,
          },
        },
      };
    }

    if (pathname === '/api/ready' && method === 'GET') {
      return { status: 'ready', storageHealthy: true, staticFallback: true, timestamp: now().toISOString() };
    }

    if (pathname === '/api/meta' && method === 'GET') {
      return {
        meta: clone(state.meta),
        version: state.meta?.version || '1.0.0',
        enableDemoReset: true,
        staticFallback: true,
        enums: {
          stages: STAGES,
          stageLabels: STAGE_LABELS,
          allowedTransitions: ALLOWED_TRANSITIONS,
          jobStatuses: JOB_STATUSES,
          workModes: WORK_MODES,
          employmentTypes: EMPLOYMENT_TYPES,
          interviewFormats: INTERVIEW_FORMATS,
          departments: DEPARTMENTS,
        },
        licenses: [
          { component: 'TalentFlow Demo Source Code', origin: 'Original implementation', license: 'MIT' },
          { component: 'Synthetic Seed Dataset', origin: 'Generated original fictional records (@example.test)', license: 'CC0-1.0' },
          { component: 'Inline SVG Brand Mark & UI Icons', origin: 'Original hand-authored SVG', license: 'MIT' },
          { component: 'Browser Static Storage Adapter', origin: 'Client-side localStorage fallback (./local-api.js)', license: 'MIT' },
          { component: 'UI Typography', origin: 'Local OS system font stack (zero CDN calls)', license: 'System-provided' },
        ],
      };
    }

    if (pathname === '/api/dashboard' && method === 'GET') {
      return computeDashboardMetrics(state, now());
    }

    if (pathname === '/api/jobs' && method === 'GET') {
      const statusFilter = cleanString(searchParams.get('status') || '', 20).toLowerCase();
      const deptFilter = cleanString(searchParams.get('department') || '', 50);
      const modeFilter = cleanString(searchParams.get('workMode') || '', 20);
      const query = cleanString(searchParams.get('q') || '', 80).toLowerCase();

      const applicantCounts = new Map();
      for (const cand of state.candidates) {
        applicantCounts.set(cand.jobId, (applicantCounts.get(cand.jobId) || 0) + 1);
      }

      const jobs = state.jobs
        .filter((job) => {
          if (statusFilter && statusFilter !== 'all' && job.status !== statusFilter) return false;
          if (deptFilter && deptFilter !== 'all' && job.department !== deptFilter) return false;
          if (modeFilter && modeFilter !== 'all' && job.workMode !== modeFilter) return false;
          if (query) {
            const hay = `${job.id} ${job.title} ${job.department} ${job.location} ${job.skills.join(' ')}`.toLowerCase();
            if (!hay.includes(query)) return false;
          }
          return true;
        })
        .map((job) => ({ ...clone(job), applicantCount: applicantCounts.get(job.id) || 0 }));

      return { jobs, total: jobs.length };
    }

    if (pathname === '/api/jobs' && method === 'POST') {
      const validated = validateJobPayload(body, { partial: false });
      const job = await mutate((draft) => {
        const ts = now().toISOString();
        const created = { id: nextId(draft, 'job', 'JOB'), ...validated, createdAt: ts, updatedAt: ts };
        draft.jobs.unshift(created);
        recordActivity(draft, 'job_created', created.id, `New role posted: ${created.title} (${created.id}).`, ts);
        return { ...clone(created), applicantCount: 0 };
      });
      return { job };
    }

    const jobMatch = pathname.match(/^\/api\/jobs\/(JOB-\d+)$/);
    if (jobMatch) {
      const jobId = jobMatch[1];
      if (method === 'GET') {
        const found = state.jobs.find((j) => j.id === jobId);
        if (!found) throw createApiError(404, 'NOT_FOUND', `Job ${jobId} was not found.`);
        const applicantCount = state.candidates.filter((c) => c.jobId === jobId).length;
        return { job: { ...clone(found), applicantCount } };
      }
      if (method === 'PATCH') {
        const validated = validateJobPayload(body, { partial: true });
        const updated = await mutate((draft) => {
          const job = draft.jobs.find((j) => j.id === jobId);
          if (!job) throw createApiError(404, 'NOT_FOUND', `Job ${jobId} was not found.`);
          const prevStatus = job.status;
          Object.assign(job, validated, { updatedAt: now().toISOString() });
          const msg =
            validated.status && validated.status !== prevStatus
              ? `${job.title} (${job.id}) status changed from ${prevStatus} to ${validated.status}.`
              : `${job.title} (${job.id}) details updated.`;
          recordActivity(draft, 'job_updated', job.id, msg, job.updatedAt);
          return { ...clone(job), applicantCount: draft.candidates.filter((c) => c.jobId === jobId).length };
        });
        return { job: updated };
      }
    }

    if (pathname === '/api/candidates' && method === 'GET') {
      const stageFilter = cleanString(searchParams.get('stage') || '', 20).toLowerCase();
      const jobFilter = cleanString(searchParams.get('jobId') || '', 20);
      const sourceFilter = cleanString(searchParams.get('source') || '', 40);
      const query = cleanString(searchParams.get('q') || '', 80).toLowerCase();

      const candidates = state.candidates
        .map((c) => enrichCandidate(c, state))
        .filter((c) => {
          if (stageFilter && stageFilter !== 'all' && c.stage !== stageFilter) return false;
          if (jobFilter && jobFilter !== 'all' && c.jobId !== jobFilter) return false;
          if (sourceFilter && sourceFilter !== 'all' && c.source !== sourceFilter) return false;
          if (query) {
            const hay = `${c.id} ${c.fullName} ${c.email} ${c.jobTitle} ${c.location} ${c.skills.join(' ')} ${(c.tags || []).join(' ')}`.toLowerCase();
            if (!hay.includes(query)) return false;
          }
          return true;
        })
        .sort((a, b) => Date.parse(b.stageUpdatedAt) - Date.parse(a.stageUpdatedAt));

      return { candidates: clone(candidates), total: candidates.length };
    }

    if (pathname === '/api/applications' && method === 'POST') {
      const validated = validateApplicationPayload(body);
      const created = await mutate((draft) => {
        const job = draft.jobs.find((j) => j.id === validated.jobId);
        if (!job) throw createApiError(404, 'NOT_FOUND', `Role ${validated.jobId} was not found.`);
        if (job.status !== 'open') {
          throw createApiError(409, 'ROLE_NOT_OPEN', `Role ${job.title} (${job.id}) is currently ${job.status} and not accepting applications.`);
        }
        const duplicate = draft.candidates.find(
          (c) => c.jobId === job.id && c.email.toLowerCase() === validated.email
        );
        if (duplicate) {
          throw createApiError(409, 'DUPLICATE_APPLICATION', `An application for ${job.id} already exists for this email (${duplicate.id}).`);
        }
        const ts = now().toISOString();
        const candidate = {
          id: nextId(draft, 'candidate', 'APP'),
          jobId: validated.jobId,
          fullName: validated.fullName,
          email: validated.email,
          location: validated.location,
          source: validated.source,
          stage: 'applied',
          yearsExperience: validated.yearsExperience,
          skills: validated.skills,
          summary: validated.summary,
          appliedAt: ts,
          stageUpdatedAt: ts,
          scores: null,
          tags: ['New', 'Self-Service'],
        };
        draft.candidates.unshift(candidate);
        recordActivity(draft, 'application_received', candidate.id, `${candidate.fullName} applied for ${job.title} (${job.id}).`, ts);
        return clone(enrichCandidate(candidate, draft));
      });
      return {
        receiptId: created.id,
        candidate: created,
        notice: 'Simulated demo application saved in browser localStorage. No external email was sent.',
      };
    }

    if (pathname === '/api/applications/lookup' && method === 'POST') {
      const receiptId = cleanString(body.receiptId, 20).toUpperCase();
      const email = cleanString(body.email, 120).toLowerCase();
      if (!receiptId || !email) {
        throw createApiError(400, 'VALIDATION_ERROR', 'Both Receipt ID and email address are required.', {
          receiptId: !receiptId ? 'Receipt ID is required.' : undefined,
          email: !email ? 'Email address is required.' : undefined,
        });
      }
      const candidate = state.candidates.find((c) => c.id === receiptId && c.email.toLowerCase() === email);
      if (!candidate) {
        throw createApiError(404, 'APPLICATION_NOT_FOUND', 'No simulated application matched that Receipt ID and email.');
      }
      const job = state.jobs.find((j) => j.id === candidate.jobId);
      const nextInterview =
        state.interviews
          .filter((iv) => iv.candidateId === candidate.id && iv.status === 'scheduled')
          .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))[0] || null;
      return {
        application: {
          receiptId: candidate.id,
          jobId: candidate.jobId,
          jobTitle: job ? job.title : 'Role',
          stage: candidate.stage,
          stageLabel: STAGE_LABELS[candidate.stage],
          appliedAt: candidate.appliedAt,
          stageUpdatedAt: candidate.stageUpdatedAt,
          upcomingInterview: nextInterview
            ? { scheduledFor: nextInterview.scheduledFor, format: nextInterview.format, durationMinutes: nextInterview.durationMinutes }
            : null,
        },
      };
    }

    const candDetailMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)$/);
    if (candDetailMatch && method === 'GET') {
      const candidateId = candDetailMatch[1];
      const candidate = state.candidates.find((c) => c.id === candidateId);
      if (!candidate) throw createApiError(404, 'NOT_FOUND', `Candidate ${candidateId} was not found.`);
      const notes = state.notes
        .filter((n) => n.candidateId === candidateId)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const interviews = state.interviews
        .filter((iv) => iv.candidateId === candidateId)
        .sort((a, b) => Date.parse(b.scheduledFor) - Date.parse(a.scheduledFor));
      const timeline = state.activity.filter(
        (a) => a.entityId === candidateId || interviews.some((iv) => iv.id === a.entityId)
      );
      return {
        candidate: clone(enrichCandidate(candidate, state)),
        notes: clone(notes),
        interviews: clone(interviews),
        timeline: clone(timeline),
      };
    }

    const stageMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/stage$/);
    if (stageMatch && method === 'PATCH') {
      const candidateId = stageMatch[1];
      const targetStage = cleanString(body.stage, 20).toLowerCase();
      const transitionNote = cleanString(body.note || '', 400);
      const updated = await mutate((draft) => {
        const candidate = draft.candidates.find((c) => c.id === candidateId);
        if (!candidate) throw createApiError(404, 'NOT_FOUND', `Candidate ${candidateId} was not found.`);
        validateStageTransition(candidate.stage, targetStage);
        const prevStage = candidate.stage;
        const ts = now().toISOString();
        candidate.stage = targetStage;
        candidate.stageUpdatedAt = ts;
        const job = draft.jobs.find((j) => j.id === candidate.jobId);
        recordActivity(
          draft,
          'stage_changed',
          candidate.id,
          `${candidate.fullName} moved from ${STAGE_LABELS[prevStage]} to ${STAGE_LABELS[targetStage]} (${job ? job.id : candidate.jobId}).`,
          ts
        );
        if (transitionNote) {
          draft.notes.unshift({
            id: nextId(draft, 'note', 'NOTE'),
            candidateId: candidate.id,
            author: 'Workflow Transition (Simulated)',
            content: `[${STAGE_LABELS[prevStage]} → ${STAGE_LABELS[targetStage]}] ${transitionNote}`,
            createdAt: ts,
          });
        }
        return clone(enrichCandidate(candidate, draft));
      });
      return { candidate: updated };
    }

    const scoreMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/scores$/);
    if (scoreMatch && method === 'PUT') {
      const candidateId = scoreMatch[1];
      const scores = validateScorecardPayload(body);
      const updated = await mutate((draft) => {
        const candidate = draft.candidates.find((c) => c.id === candidateId);
        if (!candidate) throw createApiError(404, 'NOT_FOUND', `Candidate ${candidateId} was not found.`);
        candidate.scores = scores;
        const avg = ((scores.technical + scores.communication + scores.roleFit) / 3).toFixed(1);
        recordActivity(draft, 'scorecard_updated', candidate.id, `Scorecard updated for ${candidate.fullName} (avg ${avg}/5.0).`, now().toISOString());
        return clone(enrichCandidate(candidate, draft));
      });
      return { candidate: updated };
    }

    const noteMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/notes$/);
    if (noteMatch && method === 'POST') {
      const candidateId = noteMatch[1];
      const validated = validateNotePayload(body);
      const note = await mutate((draft) => {
        const candidate = draft.candidates.find((c) => c.id === candidateId);
        if (!candidate) throw createApiError(404, 'NOT_FOUND', `Candidate ${candidateId} was not found.`);
        const ts = now().toISOString();
        const created = { id: nextId(draft, 'note', 'NOTE'), candidateId, author: validated.author, content: validated.content, createdAt: ts };
        draft.notes.unshift(created);
        recordActivity(draft, 'note_added', candidateId, `Recruiter note added for ${candidate.fullName}.`, ts);
        return clone(created);
      });
      return { note };
    }

    const interviewMatch = pathname.match(/^\/api\/candidates\/(APP-\d+)\/interviews$/);
    if (interviewMatch && method === 'POST') {
      const candidateId = interviewMatch[1];
      const validated = validateInterviewPayload(body, now());
      const interview = await mutate((draft) => {
        const candidate = draft.candidates.find((c) => c.id === candidateId);
        if (!candidate) throw createApiError(404, 'NOT_FOUND', `Candidate ${candidateId} was not found.`);
        const created = { id: nextId(draft, 'interview', 'INT'), candidateId, jobId: candidate.jobId, ...validated, status: 'scheduled' };
        draft.interviews.push(created);
        recordActivity(
          draft,
          'interview_scheduled',
          created.id,
          `Interview scheduled with ${candidate.fullName} for ${created.scheduledFor.slice(0, 10)} (simulated).`,
          now().toISOString()
        );
        return clone(created);
      });
      return { interview, notice: 'Simulated interview saved in browser localStorage. No calendar invitation was sent.' };
    }

    if (pathname === '/api/audit' && method === 'GET') {
      return {
        generatedAt: now().toISOString(),
        synthetic: true,
        staticFallback: true,
        count: state.activity.length,
        events: clone(state.activity),
      };
    }

    if (pathname === '/api/admin/reset' && method === 'POST') {
      const confirmKey = Object.keys(headers).find((k) => k.toLowerCase() === 'x-demo-confirm');
      const confirmValue = confirmKey ? String(headers[confirmKey]) : '';
      if (confirmValue !== 'reset') {
        throw createApiError(400, 'CONFIRMATION_REQUIRED', 'Include header X-Demo-Confirm: reset to restore synthetic seed data.');
      }
      const seed = await loadSeedTemplate();
      const restored = clone(seed);
      recordActivity(restored, 'demo_reset', 'SYSTEM', 'Demo dataset reset to the original synthetic seed baseline.');
      persistState(restored);
      return {
        status: 'reset',
        message: 'Demo state restored to original synthetic seed data.',
        counts: {
          jobs: restored.jobs.length,
          candidates: restored.candidates.length,
          interviews: restored.interviews.length,
        },
      };
    }

    throw createApiError(404, 'NOT_FOUND', `No static demo route for ${method} ${pathname}.`);
  }

  async function exportCandidatesCsv() {
    const state = await ensureState();
    return serializeCandidatesCsv(state);
  }

  return {
    request,
    exportCandidatesCsv,
    getStorageMode: () => storageMode,
  };
}
