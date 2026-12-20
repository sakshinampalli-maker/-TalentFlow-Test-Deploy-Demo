import { createLocalApiAdapter } from './local-api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const appState = {
  activeView: 'overview',
  pipelineMode: 'board',
  apiMode: 'unknown',
  meta: null,
  dashboard: null,
  jobs: [],
  candidates: [],
  health: null,
  ready: null,
  jobFilters: { q: '', status: 'all', department: 'all', workMode: 'all' },
  pipelineFilters: { q: '', jobId: 'all', stage: 'all' },
  selectedCandidateId: null,
  preselectedApplyJobId: '',
  lastReceipt: null,
};

const localApi = createLocalApiAdapter();

const VIEW_TITLES = {
  overview: 'Overview',
  jobs: 'Open Roles',
  pipeline: 'Candidate Pipeline',
  apply: 'Careers Portal (Simulated)',
  reports: 'Data & Governance',
};

const STAGE_FILL_COLORS = {
  applied: '#64748b',
  screening: '#1e3a8a',
  interview: '#6d28d9',
  offer: '#b45309',
  hired: '#0f766e',
  rejected: '#be123c',
};

/* ---------- Safe DOM Helpers (Zero innerHTML) ---------- */

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'className') {
      node.className = value;
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dk, dv] of Object.entries(value)) {
        if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(value));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value !== null && value !== undefined) node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/* ---------- Formatting & Utilities ---------- */

function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function avatarToneClass(seed) {
  let sum = 0;
  const text = String(seed || '');
  for (let i = 0; i < text.length; i += 1) sum += text.charCodeAt(i);
  return `avatar-tone-${sum % 6}`;
}

function formatDate(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso || '');
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDateTime(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso || '');
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSalary(min, max, currency = 'USD') {
  const fmt = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  });
  return `${fmt.format(min)} – ${fmt.format(max)}`;
}

function matchBadgeClass(score) {
  if (score >= 75) return 'badge-match-high';
  if (score >= 45) return 'badge-match-mid';
  return 'badge-match-low';
}

function stageBadge(stage) {
  const label = appState.meta?.enums?.stageLabels?.[stage] || stage;
  return el('span', { className: `badge badge-${stage}` }, label);
}

function showToast(message, variant = 'info') {
  const region = document.getElementById('toast-region');
  const cls = variant === 'error' ? 'toast toast-error' : variant === 'success' ? 'toast toast-success' : 'toast';
  const toast = el('div', { className: cls, role: 'status' }, message);
  region.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

function defaultFutureDateInput(daysAhead = 3) {
  const dt = new Date(Date.now() + daysAhead * 86_400_000);
  dt.setHours(14, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

/* ---------- API Layer (Backend with Static localStorage Fallback) ---------- */

function isKnownStaticHost() {
  const host = String(window.location.hostname || '').toLowerCase();
  return window.location.protocol === 'file:' || host.endsWith('.github.io');
}

async function resolveApiMode() {
  if (appState.apiMode !== 'unknown') return appState.apiMode;
  if (isKnownStaticHost()) {
    appState.apiMode = 'static';
    return appState.apiMode;
  }
  try {
    const res = await fetch('/api/health', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const payload = await res.json();
      if (payload && payload.service === 'talentflow-recruitment-portal-demo' && payload.status === 'ok') {
        appState.apiMode = 'backend';
        return appState.apiMode;
      }
    }
  } catch {
    // Fall through cleanly to browser localStorage fallback.
  }
  appState.apiMode = 'static';
  return appState.apiMode;
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function api(path, options = {}) {
  await resolveApiMode();
  if (appState.apiMode === 'static') {
    return localApi.request(path, options);
  }
  const headers = { ...(options.headers || {}) };
  const init = { method: options.method || 'GET', headers };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, init);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code || 'REQUEST_FAILED';
    err.fields = data?.error?.fields || {};
    throw err;
  }
  return data;
}

async function refreshAllData() {
  const [meta, dashboard, jobsRes, candsRes, health, ready] = await Promise.all([
    appState.meta ? Promise.resolve(appState.meta) : api('/api/meta'),
    api('/api/dashboard'),
    api('/api/jobs'),
    api('/api/candidates'),
    api('/api/health'),
    api('/api/ready'),
  ]);
  appState.meta = meta;
  appState.dashboard = dashboard;
  appState.jobs = jobsRes.jobs;
  appState.candidates = candsRes.candidates;
  appState.health = health;
  appState.ready = ready;
}

/* ---------- Navigation ---------- */

function switchView(view) {
  if (!VIEW_TITLES[view]) return;
  appState.activeView = view;
  document.getElementById('page-title').textContent = VIEW_TITLES[view];

  for (const btn of document.querySelectorAll('.nav-item')) {
    const isActive = btn.dataset.view === view;
    btn.classList.toggle('active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }

  for (const sectionId of Object.keys(VIEW_TITLES)) {
    const sec = document.getElementById(`view-${sectionId}`);
    sec.hidden = sectionId !== view;
    sec.classList.toggle('active', sectionId === view);
  }

  if (window.location.hash !== `#${view}`) {
    history.replaceState(null, '', `#${view}`);
  }
  renderActiveView();
}

function renderActiveView() {
  switch (appState.activeView) {
    case 'overview':
      renderOverview();
      break;
    case 'jobs':
      renderJobs();
      break;
    case 'pipeline':
      renderPipeline();
      break;
    case 'apply':
      renderApplyPortal();
      break;
    case 'reports':
      renderReports();
      break;
    default:
      renderOverview();
  }
}

/* ---------- View 1: Overview ---------- */

function renderOverview() {
  const root = document.getElementById('view-overview');
  clearNode(root);
  const d = appState.dashboard;
  if (!d) return;

  const kpis = [
    { label: 'Open Roles', value: d.totals.openRoles, hint: `${d.totals.pausedRoles} paused · ${d.totals.closedRoles} closed` },
    { label: 'Active Candidates', value: d.totals.activeCandidates, hint: `${d.totals.totalCandidates} total applicants` },
    { label: 'Interviews Scheduled', value: d.totals.interviewsScheduled, hint: 'Upcoming simulated sessions' },
    { label: 'Offers Extended', value: d.totals.offersExtended, hint: `${d.totals.hired} hired in synthetic cohort` },
    { label: 'Avg Stage Velocity', value: `${d.totals.avgStageVelocityDays}d`, hint: 'Mean days since application' },
  ];

  root.appendChild(
    el(
      'section',
      { className: 'kpi-grid', 'aria-label': 'Key hiring metrics' },
      kpis.map((k) =>
        el('div', { className: 'card kpi-card' }, [
          el('div', { className: 'kpi-label' }, k.label),
          el('div', { className: 'kpi-value' }, k.value),
          el('div', { className: 'kpi-hint' }, k.hint),
        ])
      )
    )
  );

  // Funnel Card
  const maxCount = Math.max(1, ...d.funnel.map((f) => f.count));
  const funnelRows = d.funnel.map((item) => {
    const pct = Math.round((item.count / maxCount) * 100);
    const barSvg = svgEl('svg', {
      class: 'funnel-svg',
      viewBox: '0 0 100 12',
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': `${item.label}: ${item.count} candidates (${item.percent}%)`,
    }, [
      svgEl('rect', { x: 0, y: 0, width: 100, height: 12, rx: 6, fill: '#e2e8f0' }),
      item.count > 0
        ? svgEl('rect', {
            x: 0,
            y: 0,
            width: Math.max(4, pct),
            height: 12,
            rx: 6,
            fill: STAGE_FILL_COLORS[item.stage] || '#1e3a8a',
          })
        : null,
    ]);

    return el('div', { className: 'funnel-row' }, [
      el('div', { className: 'funnel-label' }, item.label),
      barSvg,
      el('div', { className: 'funnel-count' }, `${item.count} (${item.percent}%)`),
    ]);
  });

  const funnelCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('div', {}, [
        el('h2', { className: 'card-title' }, 'Hiring Funnel Breakdown'),
        el('div', { className: 'card-subtitle' }, 'Live distribution across pipeline stages'),
      ]),
      el(
        'button',
        { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => switchView('pipeline') },
        'Open Pipeline'
      ),
    ]),
    el('div', { className: 'funnel-list' }, funnelRows),
  ]);

  // Upcoming Interviews Card
  const interviewCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('div', {}, [
        el('h2', { className: 'card-title' }, 'Upcoming Interviews'),
        el('div', { className: 'card-subtitle' }, 'Simulated local schedule (no external invites)'),
      ]),
    ]),
    d.upcomingInterviews.length === 0
      ? el('div', { className: 'empty-state' }, 'No upcoming simulated interviews scheduled.')
      : el(
          'div',
          { className: 'stack-list' },
          d.upcomingInterviews.map((iv) =>
            el('div', { className: 'list-item' }, [
              el('div', {}, [
                el('div', { className: 'list-item-title' }, `${iv.candidateName} · ${iv.jobTitle}`),
                el('div', { className: 'list-item-meta' }, `${formatDateTime(iv.scheduledFor)} · ${iv.durationMinutes} min · ${iv.format}`),
                el('div', { className: 'list-item-meta' }, `Interviewer: ${iv.interviewer}`),
              ]),
              el(
                'button',
                { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openCandidateDrawer(iv.candidateId) },
                'View'
              ),
            ])
          )
        ),
  ]);

  root.appendChild(el('div', { className: 'two-col-grid' }, [funnelCard, interviewCard]));

  // Department Table + Activity
  const deptCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('h2', { className: 'card-title' }, 'Departments & Pipeline Load'),
      el(
        'button',
        { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => switchView('jobs') },
        'Manage Roles'
      ),
    ]),
    el('div', { className: 'table-wrap' }, [
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, 'Department'),
            el('th', {}, 'Open Roles'),
            el('th', {}, 'Total Roles'),
            el('th', {}, 'Candidates'),
          ]),
        ]),
        el(
          'tbody',
          {},
          d.departments.map((dept) =>
            el('tr', {}, [
              el('td', {}, el('strong', {}, dept.department)),
              el('td', {}, dept.openRoles),
              el('td', {}, dept.totalRoles),
              el('td', {}, dept.candidates),
            ])
          )
        ),
      ]),
    ]),
  ]);

  const activityCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('h2', { className: 'card-title' }, 'Recent Activity'),
      el('span', { className: 'card-subtitle' }, 'Audit trail'),
    ]),
    el(
      'div',
      {},
      d.recentActivity.slice(0, 8).map((ev) =>
        el('div', { className: 'activity-item' }, [
          el('div', {}, ev.message),
          el('div', { className: 'activity-time' }, formatDateTime(ev.timestamp)),
        ])
      )
    ),
  ]);

  root.appendChild(el('div', { className: 'two-col-grid' }, [deptCard, activityCard]));
}

/* ---------- View 2: Open Roles ---------- */

function renderJobs() {
  const root = document.getElementById('view-jobs');
  clearNode(root);
  const f = appState.jobFilters;

  const departments = ['all', ...(appState.meta?.enums?.departments || [])];
  const modes = ['all', ...(appState.meta?.enums?.workModes || [])];
  const statuses = ['all', ...(appState.meta?.enums?.jobStatuses || [])];

  const filterBar = el('div', { className: 'filter-bar' }, [
    el('input', {
      type: 'search',
      className: 'input input-search',
      placeholder: 'Search title, skill, location, or role ID...',
      'aria-label': 'Search roles',
      value: f.q,
      onInput: (e) => {
        appState.jobFilters.q = e.target.value;
        renderJobGrid(gridWrap);
      },
    }),
    el(
      'select',
      {
        className: 'select',
        'aria-label': 'Filter by status',
        value: f.status,
        onChange: (e) => {
          appState.jobFilters.status = e.target.value;
          renderJobGrid(gridWrap);
        },
      },
      statuses.map((st) =>
        el('option', { value: st, selected: f.status === st }, st === 'all' ? 'All statuses' : st.charAt(0).toUpperCase() + st.slice(1))
      )
    ),
    el(
      'select',
      {
        className: 'select',
        'aria-label': 'Filter by department',
        value: f.department,
        onChange: (e) => {
          appState.jobFilters.department = e.target.value;
          renderJobGrid(gridWrap);
        },
      },
      departments.map((d) => el('option', { value: d, selected: f.department === d }, d === 'all' ? 'All departments' : d))
    ),
    el(
      'select',
      {
        className: 'select',
        'aria-label': 'Filter by work mode',
        value: f.workMode,
        onChange: (e) => {
          appState.jobFilters.workMode = e.target.value;
          renderJobGrid(gridWrap);
        },
      },
      modes.map((m) => el('option', { value: m, selected: f.workMode === m }, m === 'all' ? 'All work modes' : m))
    ),
  ]);

  const gridWrap = el('div', {});
  root.appendChild(filterBar);
  root.appendChild(gridWrap);
  renderJobGrid(gridWrap);
}

function renderJobGrid(container) {
  clearNode(container);
  const f = appState.jobFilters;
  const q = f.q.trim().toLowerCase();

  const filtered = appState.jobs.filter((job) => {
    if (f.status !== 'all' && job.status !== f.status) return false;
    if (f.department !== 'all' && job.department !== f.department) return false;
    if (f.workMode !== 'all' && job.workMode !== f.workMode) return false;
    if (q) {
      const hay = `${job.id} ${job.title} ${job.department} ${job.location} ${job.skills.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    container.appendChild(el('div', { className: 'card empty-state' }, 'No roles match your current filters.'));
    return;
  }

  const grid = el(
    'div',
    { className: 'jobs-grid' },
    filtered.map((job) => {
      const statusSelect = el(
        'select',
        {
          className: 'select',
          'aria-label': `Change status for ${job.title}`,
          onChange: async (e) => {
            try {
              await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: { status: e.target.value } });
              await refreshAllData();
              showToast(`${job.id} marked as ${e.target.value}.`, 'success');
              renderJobs();
            } catch (err) {
              showToast(err.message, 'error');
              e.target.value = job.status;
            }
          },
        },
        (appState.meta?.enums?.jobStatuses || ['open', 'paused', 'closed']).map((st) =>
          el('option', { value: st, selected: job.status === st }, st.charAt(0).toUpperCase() + st.slice(1))
        )
      );

      return el('article', { className: 'card job-card' }, [
        el('div', { className: 'job-card-top' }, [
          el('div', {}, [
            el('h2', { className: 'job-title' }, job.title),
            el('div', { className: 'job-meta' }, `${job.id} · ${job.department} · ${job.location} (${job.workMode})`),
          ]),
          el('span', { className: `badge badge-${job.status}` }, job.status.toUpperCase()),
        ]),
        el('p', { className: 'job-desc' }, job.description),
        el('div', { className: 'kv-grid' }, [
          el('div', {}, [
            el('div', { className: 'kv-label' }, 'Band (Simulated)'),
            el('div', { className: 'kv-val' }, formatSalary(job.salaryMin, job.salaryMax, job.currency)),
          ]),
          el('div', {}, [
            el('div', { className: 'kv-label' }, 'Applicants / Target'),
            el('div', { className: 'kv-val' }, `${job.applicantCount} applied · ${job.targetHires} hire${job.targetHires === 1 ? '' : 's'}`),
          ]),
        ]),
        el(
          'div',
          { className: 'chip-row' },
          job.skills.map((sk) => el('span', { className: 'badge-skill' }, sk))
        ),
        el('div', { className: 'job-footer' }, [
          statusSelect,
          el('div', { className: 'inline-actions' }, [
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                onClick: () => {
                  appState.pipelineFilters.jobId = job.id;
                  switchView('pipeline');
                },
              },
              `Applicants (${job.applicantCount})`
            ),
            job.status === 'open'
              ? el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onClick: () => {
                      appState.preselectedApplyJobId = job.id;
                      switchView('apply');
                    },
                  },
                  'Apply Demo'
                )
              : null,
          ]),
        ]),
      ]);
    })
  );

  container.appendChild(grid);
}

/* ---------- View 3: Candidate Pipeline ---------- */

function getFilteredCandidates() {
  const f = appState.pipelineFilters;
  const q = f.q.trim().toLowerCase();
  return appState.candidates.filter((c) => {
    if (f.jobId !== 'all' && c.jobId !== f.jobId) return false;
    if (f.stage !== 'all' && c.stage !== f.stage) return false;
    if (q) {
      const hay = `${c.id} ${c.fullName} ${c.email} ${c.jobTitle} ${c.location} ${c.skills.join(' ')} ${(c.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderPipeline() {
  const root = document.getElementById('view-pipeline');
  clearNode(root);
  const f = appState.pipelineFilters;
  const stages = appState.meta?.enums?.stages || [];

  const filterBar = el('div', { className: 'filter-bar' }, [
    el('input', {
      type: 'search',
      className: 'input input-search',
      placeholder: 'Search candidate, email, skill, or tag...',
      'aria-label': 'Search candidates',
      value: f.q,
      onInput: (e) => {
        appState.pipelineFilters.q = e.target.value;
        renderPipelineBody(bodyWrap);
      },
    }),
    el(
      'select',
      {
        className: 'select',
        'aria-label': 'Filter by role',
        onChange: (e) => {
          appState.pipelineFilters.jobId = e.target.value;
          renderPipelineBody(bodyWrap);
        },
      },
      [
        el('option', { value: 'all', selected: f.jobId === 'all' }, 'All roles'),
        ...appState.jobs.map((j) => el('option', { value: j.id, selected: f.jobId === j.id }, `${j.id} · ${j.title}`)),
      ]
    ),
    el(
      'select',
      {
        className: 'select',
        'aria-label': 'Filter by stage',
        onChange: (e) => {
          appState.pipelineFilters.stage = e.target.value;
          renderPipelineBody(bodyWrap);
        },
      },
      [
        el('option', { value: 'all', selected: f.stage === 'all' }, 'All stages'),
        ...stages.map((st) =>
          el('option', { value: st, selected: f.stage === st }, appState.meta?.enums?.stageLabels?.[st] || st)
        ),
      ]
    ),
    el('div', { className: 'segmented', role: 'group', 'aria-label': 'Pipeline layout mode' }, [
      el(
        'button',
        {
          type: 'button',
          className: appState.pipelineMode === 'board' ? 'active' : '',
          onClick: () => {
            appState.pipelineMode = 'board';
            renderPipeline();
          },
        },
        'Board'
      ),
      el(
        'button',
        {
          type: 'button',
          className: appState.pipelineMode === 'table' ? 'active' : '',
          onClick: () => {
            appState.pipelineMode = 'table';
            renderPipeline();
          },
        },
        'Table'
      ),
    ]),
  ]);

  const hint = el(
    'div',
    { className: 'alert alert-info' },
    'Skill match % uses transparent deterministic keyword overlap against the role’s required skills—no opaque AI ranking. Drag cards between valid columns or open a candidate card to review details and advance stages with audit notes.'
  );

  const bodyWrap = el('div', {});
  root.appendChild(filterBar);
  root.appendChild(hint);
  root.appendChild(bodyWrap);
  renderPipelineBody(bodyWrap);
}

function renderPipelineBody(container) {
  clearNode(container);
  const candidates = getFilteredCandidates();
  const stages = appState.meta?.enums?.stages || [];

  if (appState.pipelineMode === 'table') {
    if (candidates.length === 0) {
      container.appendChild(el('div', { className: 'card empty-state' }, 'No candidates match your current filters.'));
      return;
    }
    container.appendChild(
      el('div', { className: 'table-wrap' }, [
        el('table', {}, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', {}, 'Candidate'),
              el('th', {}, 'Role'),
              el('th', {}, 'Stage'),
              el('th', {}, 'Keyword Match'),
              el('th', {}, 'Experience'),
              el('th', {}, 'Next Interview'),
              el('th', {}, 'Action'),
            ]),
          ]),
          el(
            'tbody',
            {},
            candidates.map((c) =>
              el('tr', {}, [
                el('td', {}, [
                  el('div', { className: 'cand-card-head' }, [
                    el('span', { className: `avatar ${avatarToneClass(c.fullName)}` }, initials(c.fullName)),
                    el('div', {}, [
                      el('div', { className: 'cand-name' }, c.fullName),
                      el('div', { className: 'cand-role' }, `${c.id} · ${c.email}`),
                    ]),
                  ]),
                ]),
                el('td', {}, [el('div', {}, c.jobTitle), el('div', { className: 'cand-role' }, c.department)]),
                el('td', {}, stageBadge(c.stage)),
                el('td', {}, el('span', { className: `badge ${matchBadgeClass(c.skillMatch.score)}` }, `${c.skillMatch.score}%`)),
                el('td', {}, `${c.yearsExperience} yrs`),
                el('td', {}, c.nextInterview ? formatDateTime(c.nextInterview.scheduledFor) : '—'),
                el(
                  'td',
                  {},
                  el(
                    'button',
                    { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => openCandidateDrawer(c.id) },
                    'Inspect'
                  )
                ),
              ])
            )
          ),
        ]),
      ])
    );
    return;
  }

  const board = el(
    'div',
    { className: 'kanban-board', 'aria-label': 'Candidate stage board' },
    stages.map((stage) => {
      const colItems = candidates.filter((c) => c.stage === stage);
      const col = el('section', {
        className: 'kanban-col',
        dataset: { stage },
        'aria-label': `${appState.meta?.enums?.stageLabels?.[stage] || stage} column`,
        onDragover: (e) => {
          e.preventDefault();
          col.classList.add('drag-over');
        },
        onDragleave: () => col.classList.remove('drag-over'),
        onDrop: async (e) => {
          e.preventDefault();
          col.classList.remove('drag-over');
          const candId = e.dataTransfer?.getData('text/plain');
          if (!candId) return;
          const cand = appState.candidates.find((item) => item.id === candId);
          if (!cand || cand.stage === stage) return;
          try {
            await api(`/api/candidates/${candId}/stage`, { method: 'PATCH', body: { stage } });
            await refreshAllData();
            showToast(`${cand.fullName} moved to ${appState.meta.enums.stageLabels[stage]}.`, 'success');
            renderActiveView();
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      }, [
        el('div', { className: 'kanban-col-head' }, [
          el('span', { className: 'kanban-col-title' }, appState.meta?.enums?.stageLabels?.[stage] || stage),
          el('span', { className: 'kanban-count' }, colItems.length),
        ]),
        ...(colItems.length === 0
          ? [el('div', { className: 'empty-state' }, 'No candidates')]
          : colItems.map((c) =>
              el(
                'article',
                {
                  className: 'cand-card',
                  draggable: 'true',
                  tabindex: '0',
                  role: 'button',
                  'aria-label': `Open details for ${c.fullName}, ${c.jobTitle}, ${c.skillMatch.score}% keyword match`,
                  onDragstart: (e) => {
                    e.dataTransfer?.setData('text/plain', c.id);
                  },
                  onClick: () => openCandidateDrawer(c.id),
                  onKeydown: (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openCandidateDrawer(c.id);
                    }
                  },
                },
                [
                  el('div', { className: 'cand-card-head' }, [
                    el('span', { className: `avatar ${avatarToneClass(c.fullName)}` }, initials(c.fullName)),
                    el('div', {}, [
                      el('div', { className: 'cand-name' }, c.fullName),
                      el('div', { className: 'cand-role' }, c.jobTitle),
                    ]),
                  ]),
                  el('div', { className: 'cand-card-meta' }, [
                    el('span', { className: `badge ${matchBadgeClass(c.skillMatch.score)}` }, `${c.skillMatch.score}% match`),
                    el('span', {}, `${c.yearsExperience}y exp`),
                  ]),
                  c.nextInterview
                    ? el('div', { className: 'cand-role' }, `Interview: ${formatDate(c.nextInterview.scheduledFor)}`)
                    : null,
                ]
              )
            )),
      ]);
      return col;
    })
  );

  container.appendChild(board);
}

/* ---------- Candidate Detail Drawer ---------- */

let lastDrawerTrigger = null;

async function openCandidateDrawer(candidateId) {
  const drawer = document.getElementById('candidate-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  const body = document.getElementById('drawer-body');
  const wasClosed = drawer.hidden;

  if (wasClosed && document.activeElement instanceof HTMLElement) {
    lastDrawerTrigger = document.activeElement;
  }

  appState.selectedCandidateId = candidateId;
  drawer.hidden = false;
  backdrop.hidden = false;
  document.body.classList.add('drawer-open');
  document.getElementById('drawer-title').textContent = 'Loading...';
  document.getElementById('drawer-subtitle').textContent = candidateId;
  clearNode(body);
  body.appendChild(el('div', { className: 'empty-state' }, 'Fetching candidate record...'));
  if (wasClosed) {
    document.getElementById('btn-close-drawer').focus();
  }

  try {
    const detail = await api(`/api/candidates/${candidateId}`);
    if (appState.selectedCandidateId !== candidateId) return;
    renderCandidateDrawerContent(detail);
  } catch (err) {
    if (appState.selectedCandidateId !== candidateId) return;
    clearNode(body);
    body.appendChild(el('div', { className: 'alert alert-error' }, err.message));
  }
}

function closeCandidateDrawer() {
  const drawer = document.getElementById('candidate-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (!drawer || drawer.hidden) {
    appState.selectedCandidateId = null;
    if (backdrop) backdrop.hidden = true;
    document.body.classList.remove('drawer-open');
    return;
  }
  appState.selectedCandidateId = null;
  drawer.hidden = true;
  backdrop.hidden = true;
  document.body.classList.remove('drawer-open');
  document.getElementById('drawer-title').textContent = 'Candidate Details';
  document.getElementById('drawer-subtitle').textContent = '';
  clearNode(document.getElementById('drawer-body'));
  if (lastDrawerTrigger && lastDrawerTrigger.isConnected) {
    lastDrawerTrigger.focus();
  }
  lastDrawerTrigger = null;
}

function renderCandidateDrawerContent({ candidate: c, notes, interviews, timeline }) {
  document.getElementById('drawer-title').textContent = c.fullName;
  document.getElementById('drawer-subtitle').textContent = `${c.id} · ${c.jobTitle} (${c.jobId}) · ${c.email}`;

  const body = document.getElementById('drawer-body');
  clearNode(body);

  // Profile summary & transparent skill match
  body.appendChild(
    el('section', { className: 'drawer-section' }, [
      el('div', { className: 'inline-actions' }, [
        stageBadge(c.stage),
        el('span', { className: `badge ${matchBadgeClass(c.skillMatch.score)}` }, `${c.skillMatch.score}% keyword match`),
        el('span', { className: 'badge badge-skill' }, c.source),
      ]),
      el('p', { className: 'muted-text spacer-top' }, c.summary),
      el('hr', { className: 'divider' }),
      el('div', { className: 'kv-grid' }, [
        el('div', {}, [el('div', { className: 'kv-label' }, 'Location'), el('div', { className: 'kv-val' }, c.location)]),
        el('div', {}, [el('div', { className: 'kv-label' }, 'Experience'), el('div', { className: 'kv-val' }, `${c.yearsExperience} years`)]),
        el('div', {}, [el('div', { className: 'kv-label' }, 'Applied'), el('div', { className: 'kv-val' }, formatDate(c.appliedAt))]),
        el('div', {}, [el('div', { className: 'kv-label' }, 'Stage Updated'), el('div', { className: 'kv-val' }, formatDate(c.stageUpdatedAt))]),
      ]),
      el('hr', { className: 'divider' }),
      el('div', { className: 'kv-label' }, 'Matched required skills'),
      el(
        'div',
        { className: 'chip-row spacer-top' },
        c.skillMatch.matched.length > 0
          ? c.skillMatch.matched.map((sk) => el('span', { className: 'badge badge-hired' }, `✓ ${sk}`))
          : [el('span', { className: 'cand-role' }, 'No exact keyword matches yet')]
      ),
      c.skillMatch.missing.length > 0
        ? el('div', { className: 'spacer-top' }, [
            el('div', { className: 'kv-label' }, 'Missing required keywords'),
            el(
              'div',
              { className: 'chip-row spacer-top' },
              c.skillMatch.missing.map((sk) => el('span', { className: 'badge badge-skill' }, sk))
            ),
          ])
        : null,
    ])
  );

  // Stage transition form
  const nextStages = c.allowedNextStages || [];
  const stageSelect = el(
    'select',
    { className: 'select', 'aria-label': 'Target pipeline stage' },
    nextStages.map((st) => el('option', { value: st }, appState.meta.enums.stageLabels[st] || st))
  );
  const stageNoteInput = el('input', {
    className: 'input',
    type: 'text',
    placeholder: 'Optional transition note (logged in timeline)...',
    maxlength: '400',
  });

  body.appendChild(
    el('section', { className: 'drawer-section' }, [
      el('h3', {}, 'Advance Pipeline Stage'),
      el(
        'form',
        {
          className: 'stack-list',
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              await api(`/api/candidates/${c.id}/stage`, {
                method: 'PATCH',
                body: { stage: stageSelect.value, note: stageNoteInput.value },
              });
              await refreshAllData();
              showToast(`Moved ${c.fullName} to ${appState.meta.enums.stageLabels[stageSelect.value]}.`, 'success');
              renderActiveView();
              await openCandidateDrawer(c.id);
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        },
        [
          el('div', { className: 'inline-actions' }, [
            stageSelect,
            el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, 'Move Stage'),
          ]),
          stageNoteInput,
        ]
      ),
    ])
  );

  // Scorecard
  const techInput = el('select', { className: 'select', 'aria-label': 'Technical rating' }, [1, 2, 3, 4, 5].map((n) => el('option', { value: n, selected: (c.scores?.technical || 4) === n }, `${n} / 5`)));
  const commInput = el('select', { className: 'select', 'aria-label': 'Communication rating' }, [1, 2, 3, 4, 5].map((n) => el('option', { value: n, selected: (c.scores?.communication || 4) === n }, `${n} / 5`)));
  const fitInput = el('select', { className: 'select', 'aria-label': 'Role fit rating' }, [1, 2, 3, 4, 5].map((n) => el('option', { value: n, selected: (c.scores?.roleFit || 4) === n }, `${n} / 5`)));

  body.appendChild(
    el('section', { className: 'drawer-section' }, [
      el('h3', {}, c.scores ? 'Interview Scorecard (Saved)' : 'Add Interview Scorecard'),
      el(
        'form',
        {
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              await api(`/api/candidates/${c.id}/scores`, {
                method: 'PUT',
                body: {
                  technical: Number(techInput.value),
                  communication: Number(commInput.value),
                  roleFit: Number(fitInput.value),
                },
              });
              await refreshAllData();
              showToast('Scorecard saved.', 'success');
              await openCandidateDrawer(c.id);
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        },
        [
          el('div', { className: 'form-grid' }, [
            el('label', { className: 'field' }, [el('span', {}, 'Technical'), techInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Communication'), commInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Role Fit'), fitInput]),
            el('div', { className: 'field' }, [
              el('span', {}, 'Average'),
              el(
                'div',
                { className: 'kv-val' },
                c.scores
                  ? `${((c.scores.technical + c.scores.communication + c.scores.roleFit) / 3).toFixed(1)} / 5.0`
                  : 'Not yet scored'
              ),
            ]),
          ]),
          el('div', { className: 'spacer-top' }, [
            el('button', { type: 'submit', className: 'btn btn-secondary btn-sm' }, 'Save Scorecard'),
          ]),
        ]
      ),
    ])
  );

  // Interview Scheduler
  const dtInput = el('input', { className: 'input', type: 'datetime-local', value: defaultFutureDateInput(4), required: true });
  const durInput = el('select', { className: 'select' }, [30, 45, 60, 90].map((m) => el('option', { value: m, selected: m === 45 }, `${m} minutes`)));
  const intvInput = el('input', { className: 'input', type: 'text', value: 'Asha Nair (Simulated)', required: true, maxlength: '80' });
  const fmtInput = el(
    'select',
    { className: 'select' },
    (appState.meta?.enums?.interviewFormats || []).map((fm) => el('option', { value: fm }, fm))
  );
  const intNoteInput = el('input', { className: 'input', type: 'text', placeholder: 'Agenda or focus area...', maxlength: '400' });

  body.appendChild(
    el('section', { className: 'drawer-section' }, [
      el('h3', {}, 'Interviews (Simulated Booking)'),
      interviews.length > 0
        ? el(
            'div',
            { className: 'stack-list' },
            interviews.map((iv) =>
              el('div', { className: 'list-item' }, [
                el('div', {}, [
                  el('div', { className: 'list-item-title' }, `${formatDateTime(iv.scheduledFor)} · ${iv.durationMinutes} min`),
                  el('div', { className: 'list-item-meta' }, `${iv.format} · ${iv.interviewer}`),
                  iv.note ? el('div', { className: 'list-item-meta' }, iv.note) : null,
                ]),
                el('span', { className: `badge ${iv.status === 'completed' ? 'badge-hired' : 'badge-interview'}` }, iv.status),
              ])
            )
          )
        : el('div', { className: 'cand-role' }, 'No interviews scheduled yet.'),
      el('hr', { className: 'divider' }),
      el(
        'form',
        {
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              const iso = new Date(dtInput.value).toISOString();
              await api(`/api/candidates/${c.id}/interviews`, {
                method: 'POST',
                body: {
                  scheduledFor: iso,
                  durationMinutes: Number(durInput.value),
                  interviewer: intvInput.value,
                  format: fmtInput.value,
                  note: intNoteInput.value,
                },
              });
              await refreshAllData();
              showToast('Simulated interview scheduled locally.', 'success');
              renderActiveView();
              await openCandidateDrawer(c.id);
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        },
        [
          el('div', { className: 'form-grid' }, [
            el('label', { className: 'field' }, [el('span', {}, 'Date & Time'), dtInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Duration'), durInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Interviewer'), intvInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Format'), fmtInput]),
            el('label', { className: 'field field-span-2' }, [el('span', {}, 'Focus / Note'), intNoteInput]),
          ]),
          el('div', { className: 'spacer-top' }, [
            el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, 'Schedule Simulated Interview'),
          ]),
        ]
      ),
    ])
  );

  // Recruiter Notes
  const noteAuthor = el('input', { className: 'input', type: 'text', value: 'Recruiter (Simulated)', required: true, maxlength: '80' });
  const noteContent = el('textarea', { className: 'input', rows: '2', placeholder: 'Add structured observation or follow-up...', required: true, maxlength: '600' });

  body.appendChild(
    el('section', { className: 'drawer-section' }, [
      el('h3', {}, `Recruiter Notes (${notes.length})`),
      el(
        'form',
        {
          className: 'stack-list',
          onSubmit: async (e) => {
            e.preventDefault();
            try {
              await api(`/api/candidates/${c.id}/notes`, {
                method: 'POST',
                body: { author: noteAuthor.value, content: noteContent.value },
              });
              await refreshAllData();
              showToast('Note added.', 'success');
              await openCandidateDrawer(c.id);
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        },
        [
          noteAuthor,
          noteContent,
          el('div', {}, [el('button', { type: 'submit', className: 'btn btn-secondary btn-sm' }, 'Add Note')]),
        ]
      ),
      notes.length > 0
        ? el(
            'div',
            { className: 'stack-list spacer-top' },
            notes.map((n) =>
              el('div', { className: 'list-item' }, [
                el('div', {}, [
                  el('div', { className: 'list-item-title' }, n.author),
                  el('div', { className: 'muted-text' }, n.content),
                  el('div', { className: 'list-item-meta' }, formatDateTime(n.createdAt)),
                ]),
              ])
            )
          )
        : null,
    ])
  );

  // Timeline
  body.appendChild(
    el('section', { className: 'drawer-section' }, [
      el('h3', {}, 'Audit Timeline'),
      timeline.length === 0
        ? el('div', { className: 'cand-role' }, 'No recorded events yet.')
        : el(
            'div',
            {},
            timeline.map((ev) =>
              el('div', { className: 'activity-item' }, [
                el('div', {}, ev.message),
                el('div', { className: 'activity-time' }, formatDateTime(ev.timestamp)),
              ])
            )
          ),
    ])
  );
}

/* ---------- View 4: Careers Portal (Candidate Side) ---------- */

function renderApplyPortal() {
  const root = document.getElementById('view-apply');
  clearNode(root);

  const openJobs = appState.jobs.filter((j) => j.status === 'open');
  const selectedId =
    openJobs.some((j) => j.id === appState.preselectedApplyJobId)
      ? appState.preselectedApplyJobId
      : openJobs[0]?.id || '';

  const errorBox = el('div', { className: 'alert alert-error', hidden: true });
  const successBox = el('div', { className: 'alert alert-success', hidden: !appState.lastReceipt });

  if (appState.lastReceipt) {
    renderReceiptAlert(successBox, appState.lastReceipt);
  }

  const jobSelect = el(
    'select',
    { name: 'jobId', required: true },
    openJobs.map((j) =>
      el('option', { value: j.id, selected: j.id === selectedId }, `${j.title} — ${j.location} (${j.id})`)
    )
  );
  const fullNameInput = el('input', { name: 'fullName', type: 'text', required: true, maxlength: '80', placeholder: 'e.g., Jordan Rivera' });
  const emailInput = el('input', { name: 'email', type: 'email', required: true, maxlength: '120', placeholder: 'jordan.rivera@example.test' });
  const locationInput = el('input', { name: 'location', type: 'text', required: true, maxlength: '80', placeholder: 'e.g., Remote (UTC+0)' });
  const expInput = el('input', { name: 'yearsExperience', type: 'number', min: '0', max: '60', step: '0.5', value: '4', required: true });
  const skillsInput = el('input', { name: 'skills', type: 'text', required: true, placeholder: 'JavaScript, Testing, Accessibility' });
  const summaryInput = el('textarea', { name: 'summary', rows: '3', maxlength: '800', placeholder: 'Brief synthetic summary of projects and strengths...' });
  const ackInput = el('input', { name: 'syntheticAck', type: 'checkbox', required: true });

  const applyForm = el(
    'form',
    {
      className: 'card',
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        errorBox.hidden = true;
        try {
          const res = await api('/api/applications', {
            method: 'POST',
            body: {
              jobId: jobSelect.value,
              fullName: fullNameInput.value,
              email: emailInput.value,
              location: locationInput.value,
              yearsExperience: Number(expInput.value),
              skills: skillsInput.value,
              summary: summaryInput.value,
              source: 'Careers Portal',
              syntheticAck: ackInput.checked,
            },
          });
          appState.lastReceipt = {
            receiptId: res.receiptId,
            email: res.candidate.email,
            jobTitle: res.candidate.jobTitle,
            score: res.candidate.skillMatch.score,
          };
          await refreshAllData();
          showToast(`Application ${res.receiptId} submitted (simulated).`, 'success');
          renderApplyPortal();
        } catch (err) {
          const details = Object.values(err.fields || {}).filter(Boolean);
          errorBox.textContent = details.length ? `${err.message} ${details.join(' ')}` : err.message;
          errorBox.hidden = false;
        }
      },
    },
    [
      el('div', { className: 'card-header' }, [
        el('div', {}, [
          el('h2', { className: 'card-title' }, 'Submit Simulated Application'),
          el('div', { className: 'card-subtitle' }, 'Test the applicant-facing flow end-to-end with synthetic data only'),
        ]),
      ]),
      errorBox,
      successBox,
      openJobs.length === 0
        ? el('div', { className: 'alert alert-info' }, 'No open roles are currently accepting applications.')
        : el('div', { className: 'form-grid' }, [
            el('label', { className: 'field field-span-2' }, [el('span', {}, 'Open Role *'), jobSelect]),
            el('label', { className: 'field' }, [el('span', {}, 'Full Name (Synthetic) *'), fullNameInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Email (@example.test recommended) *'), emailInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Location *'), locationInput]),
            el('label', { className: 'field' }, [el('span', {}, 'Years of Experience *'), expInput]),
            el('label', { className: 'field field-span-2' }, [el('span', {}, 'Skills (comma-separated) *'), skillsInput]),
            el('label', { className: 'field field-span-2' }, [el('span', {}, 'Summary / Highlights'), summaryInput]),
            el('label', { className: 'checkbox-row field-span-2' }, [
              ackInput,
              el('span', {}, 'I confirm this is a simulated demo submission containing only synthetic, non-personal data.'),
            ]),
            el('div', { className: 'field-span-2 inline-actions' }, [
              el('button', { type: 'submit', className: 'btn btn-primary' }, 'Submit Application'),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-secondary',
                  onClick: () => {
                    fullNameInput.value = 'Samira Cho';
                    emailInput.value = `samira.cho.${Math.floor(Math.random() * 900 + 100)}@example.test`;
                    locationInput.value = 'Remote (APAC)';
                    expInput.value = '5';
                    skillsInput.value = 'JavaScript, TypeScript, Testing, Accessibility, Node.js';
                    summaryInput.value = 'Synthetic demo autofill profile for end-to-end pipeline verification.';
                    ackInput.checked = true;
                  },
                },
                'Autofill Synthetic Sample'
              ),
            ]),
          ]),
    ]
  );

  // Status Lookup Card
  const lookupIdInput = el('input', { className: 'input', type: 'text', placeholder: 'APP-1001', value: appState.lastReceipt?.receiptId || '' });
  const lookupEmailInput = el('input', { className: 'input', type: 'email', placeholder: 'nadia.patel@example.test', value: appState.lastReceipt?.email || '' });
  const lookupResult = el('div', { className: 'spacer-top' });

  const lookupCard = el(
    'form',
    {
      className: 'card',
      onSubmit: async (e) => {
        e.preventDefault();
        clearNode(lookupResult);
        try {
          const res = await api('/api/applications/lookup', {
            method: 'POST',
            body: { receiptId: lookupIdInput.value, email: lookupEmailInput.value },
          });
          const a = res.application;
          lookupResult.appendChild(
            el('div', { className: 'drawer-section' }, [
              el('div', { className: 'inline-actions' }, [
                el('strong', {}, `${a.receiptId} — ${a.jobTitle}`),
                stageBadge(a.stage),
              ]),
              el('div', { className: 'list-item-meta spacer-top' }, `Applied: ${formatDate(a.appliedAt)} · Last updated: ${formatDate(a.stageUpdatedAt)}`),
              a.upcomingInterview
                ? el('div', { className: 'list-item-meta spacer-top' }, `Upcoming Interview: ${formatDateTime(a.upcomingInterview.scheduledFor)} (${a.upcomingInterview.format}, ${a.upcomingInterview.durationMinutes} min)`)
                : el('div', { className: 'list-item-meta spacer-top' }, 'No upcoming interviews scheduled.'),
            ])
          );
        } catch (err) {
          lookupResult.appendChild(el('div', { className: 'alert alert-error' }, err.message));
        }
      },
    },
    [
      el('div', { className: 'card-header' }, [
        el('div', {}, [
          el('h2', { className: 'card-title' }, 'Check Application Status'),
          el('div', { className: 'card-subtitle' }, 'Requires both Receipt ID and matching email'),
        ]),
      ]),
      el('div', { className: 'stack-list' }, [
        el('label', { className: 'field' }, [el('span', {}, 'Receipt ID'), lookupIdInput]),
        el('label', { className: 'field' }, [el('span', {}, 'Email Address'), lookupEmailInput]),
        el('div', {}, [el('button', { type: 'submit', className: 'btn btn-secondary' }, 'Check Status')]),
      ]),
      lookupResult,
      el('p', { className: 'list-item-meta spacer-top' }, 'Demo tip: try APP-1001 with nadia.patel@example.test or your newly submitted receipt.'),
    ]
  );

  root.appendChild(el('div', { className: 'two-col-grid' }, [applyForm, lookupCard]));
}

function renderReceiptAlert(container, receipt) {
  clearNode(container);
  container.appendChild(
    el('div', { className: 'inline-actions' }, [
      el('span', {}, `Submitted! Receipt ${receipt.receiptId} for ${receipt.jobTitle} (keyword match: ${receipt.score}%). No external email sent.`),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => {
            switchView('pipeline');
            openCandidateDrawer(receipt.receiptId);
          },
        },
        'Inspect in Pipeline'
      ),
    ])
  );
}

/* ---------- View 5: Data & Governance ---------- */

function renderReports() {
  const root = document.getElementById('view-reports');
  clearNode(root);

  const h = appState.health;
  const meta = appState.meta;

  const actionsCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('div', {}, [
        el('h2', { className: 'card-title' }, 'Exports & Demo State Controls'),
        el('div', { className: 'card-subtitle' }, 'CSV export neutralizes formula injection (OWASP defense)'),
      ]),
    ]),
    el('div', { className: 'inline-actions' }, [
      appState.apiMode === 'static'
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-primary',
              onClick: async () => {
                try {
                  const csv = await localApi.exportCandidatesCsv();
                  downloadTextFile('talentflow-synthetic-candidates.csv', csv, 'text/csv; charset=utf-8');
                  showToast('Exported synthetic candidates CSV from browser storage.', 'success');
                } catch (err) {
                  showToast(err.message, 'error');
                }
              },
            },
            'Export Candidates CSV'
          )
        : el(
            'a',
            { className: 'btn btn-primary', href: '/api/export/candidates.csv', download: 'talentflow-synthetic-candidates.csv' },
            'Export Candidates CSV'
          ),
      appState.apiMode === 'static'
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary',
              onClick: async () => {
                try {
                  const audit = await localApi.request('/api/audit');
                  downloadTextFile('talentflow-synthetic-audit.json', `${JSON.stringify(audit, null, 2)}\n`, 'application/json; charset=utf-8');
                  showToast('Downloaded audit log JSON from browser storage.', 'success');
                } catch (err) {
                  showToast(err.message, 'error');
                }
              },
            },
            'Download Audit Log JSON'
          )
        : el(
            'a',
            { className: 'btn btn-secondary', href: '/api/audit', target: '_blank', rel: 'noopener' },
            'View Audit Log JSON'
          ),
      h?.enableDemoReset
        ? el(
            'button',
            { type: 'button', className: 'btn btn-danger', onClick: openResetModal },
            'Reset Synthetic Demo Data'
          )
        : el('span', { className: 'badge badge-skill' }, 'Reset disabled in this environment'),
    ]),
  ]);

  const healthCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('h2', { className: 'card-title' }, 'Live Service Health'),
      el('span', { className: 'badge badge-open' }, appState.ready?.status === 'ready' ? 'READY' : 'DEGRADED'),
    ]),
    h
      ? el('div', { className: 'kv-grid' }, [
          el('div', {}, [el('div', { className: 'kv-label' }, 'Service / Version'), el('div', { className: 'kv-val' }, `${h.service} v${h.version}`)]),
          el('div', {}, [el('div', { className: 'kv-label' }, 'Storage Mode'), el('div', { className: 'kv-val' }, h.store.mode)]),
          el('div', {}, [el('div', { className: 'kv-label' }, 'Started At'), el('div', { className: 'kv-val' }, formatDateTime(h.startedAt))]),
          el('div', {}, [el('div', { className: 'kv-label' }, 'Persisted Counts'), el('div', { className: 'kv-val' }, `${h.store.counts.jobs} roles · ${h.store.counts.candidates} candidates · ${h.store.counts.interviews} interviews`)]),
        ])
      : el('div', { className: 'empty-state' }, 'Health status unavailable.'),
  ]);

  root.appendChild(el('div', { className: 'two-col-grid' }, [actionsCard, healthCard]));

  const licenseCard = el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('div', {}, [
        el('h2', { className: 'card-title' }, 'Supplied & Licensed Asset Inventory'),
        el('div', { className: 'card-subtitle' }, 'Zero unverified third-party runtime packages, stock media, or external CDNs'),
      ]),
    ]),
    el('div', { className: 'table-wrap' }, [
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, 'Component'),
            el('th', {}, 'Origin / Provenance'),
            el('th', {}, 'License'),
          ]),
        ]),
        el(
          'tbody',
          {},
          (meta?.licenses || []).map((row) =>
            el('tr', {}, [
              el('td', {}, el('strong', {}, row.component)),
              el('td', {}, row.origin),
              el('td', {}, el('span', { className: 'badge badge-hired' }, row.license)),
            ])
          )
        ),
      ]),
    ]),
  ]);

  root.appendChild(licenseCard);
}

/* ---------- Modals ---------- */

function populateJobModalSelects() {
  const form = document.getElementById('job-form');
  const fill = (name, items) => {
    const select = form.elements[name];
    clearNode(select);
    for (const item of items) select.appendChild(el('option', { value: item }, item));
  };
  fill('department', appState.meta?.enums?.departments || []);
  fill('workMode', appState.meta?.enums?.workModes || []);
  fill('employmentType', appState.meta?.enums?.employmentTypes || []);
}

function clearJobFormErrors() {
  const errBox = document.getElementById('job-form-error');
  errBox.hidden = true;
  errBox.textContent = '';
  for (const node of document.querySelectorAll('[data-field-error]')) {
    node.textContent = '';
  }
}

function openJobModal() {
  populateJobModalSelects();
  clearJobFormErrors();
  document.getElementById('modal-backdrop').hidden = false;
  document.getElementById('job-modal').hidden = false;
  document.getElementById('job-form').elements.title.focus();
}

function closeJobModal() {
  document.getElementById('modal-backdrop').hidden = true;
  document.getElementById('job-modal').hidden = true;
}

function openResetModal() {
  document.getElementById('modal-backdrop').hidden = false;
  document.getElementById('reset-modal').hidden = false;
}

function closeResetModal() {
  document.getElementById('modal-backdrop').hidden = true;
  document.getElementById('reset-modal').hidden = true;
}

/* ---------- Bootstrapping ---------- */

function bindGlobalEvents() {
  for (const btn of document.querySelectorAll('.nav-item')) {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  }

  document.getElementById('btn-open-new-job').addEventListener('click', openJobModal);
  document.getElementById('btn-quick-apply').addEventListener('click', () => switchView('apply'));
  document.getElementById('btn-close-drawer').addEventListener('click', closeCandidateDrawer);
  document.getElementById('drawer-backdrop').addEventListener('click', closeCandidateDrawer);

  document.getElementById('btn-close-job-modal').addEventListener('click', closeJobModal);
  document.getElementById('btn-cancel-job-modal').addEventListener('click', closeJobModal);
  document.getElementById('btn-close-reset-modal').addEventListener('click', closeResetModal);
  document.getElementById('btn-cancel-reset-modal').addEventListener('click', closeResetModal);
  document.getElementById('modal-backdrop').addEventListener('click', () => {
    closeJobModal();
    closeResetModal();
  });

  document.getElementById('job-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearJobFormErrors();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/jobs', {
        method: 'POST',
        body: {
          title: fd.get('title'),
          department: fd.get('department'),
          hiringManager: fd.get('hiringManager'),
          location: fd.get('location'),
          workMode: fd.get('workMode'),
          employmentType: fd.get('employmentType'),
          targetHires: Number(fd.get('targetHires')),
          salaryMin: Number(fd.get('salaryMin')),
          salaryMax: Number(fd.get('salaryMax')),
          skills: fd.get('skills'),
          description: fd.get('description'),
        },
      });
      e.target.reset();
      closeJobModal();
      await refreshAllData();
      showToast(`Published open role ${res.job.id}: ${res.job.title}.`, 'success');
      switchView('jobs');
    } catch (err) {
      const errBox = document.getElementById('job-form-error');
      errBox.textContent = err.message;
      errBox.hidden = false;
      for (const [field, msg] of Object.entries(err.fields || {})) {
        const target = document.querySelector(`[data-field-error="${field}"]`);
        if (target) target.textContent = msg;
      }
    }
  });

  document.getElementById('btn-confirm-reset').addEventListener('click', async () => {
    try {
      await api('/api/admin/reset', {
        method: 'POST',
        headers: { 'X-Demo-Confirm': 'reset' },
      });
      appState.lastReceipt = null;
      closeResetModal();
      closeCandidateDrawer();
      await refreshAllData();
      showToast('Synthetic demo dataset restored to baseline.', 'success');
      renderActiveView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('candidate-drawer').hidden) closeCandidateDrawer();
      if (!document.getElementById('job-modal').hidden) closeJobModal();
      if (!document.getElementById('reset-modal').hidden) closeResetModal();
    }
  });
}

function updateEnvironmentBadge() {
  const badge = document.querySelector('.env-badge');
  if (!badge) return;
  if (appState.apiMode === 'static') {
    badge.textContent = 'Synthetic Dataset · Static Demo (Browser Storage)';
    badge.title = 'Running without a backend API; demo changes persist in browser localStorage.';
  } else {
    badge.textContent = 'Synthetic Dataset · Local Production Build';
    badge.title = 'All data shown is synthetic fictional demo data';
  }
}

async function init() {
  bindGlobalEvents();
  try {
    await resolveApiMode();
    updateEnvironmentBadge();
    await refreshAllData();
    const hashView = window.location.hash.replace(/^#/, '');
    switchView(VIEW_TITLES[hashView] ? hashView : 'overview');
  } catch (err) {
    const overview = document.getElementById('view-overview');
    clearNode(overview);
    overview.appendChild(el('div', { className: 'alert alert-error' }, `Failed to load demo data: ${err.message}`));
  }
}

init();
