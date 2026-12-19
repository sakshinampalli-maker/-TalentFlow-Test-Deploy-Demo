import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function writeFileAtomic(targetPath, dataString) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(dir, `${path.basename(targetPath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tempPath, dataString, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // Ignore cleanup failure when surfacing original error.
    }
    throw err;
  }
}

export class DemoStore {
  constructor({ seedPath, dataFilePath = null }) {
    this.seedPath = seedPath;
    this.dataFilePath = dataFilePath;
    this.seedData = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    this.state = null;
    this.storageHealthy = true;
    this.lastSavedAt = null;
    this.init();
  }

  init() {
    if (this.dataFilePath && fs.existsSync(this.dataFilePath)) {
      const raw = fs.readFileSync(this.dataFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.jobs) || !Array.isArray(parsed.candidates)) {
        throw new Error(`Invalid persisted state file structure at ${this.dataFilePath}`);
      }
      this.state = parsed;
      this.lastSavedAt = fs.statSync(this.dataFilePath).mtime.toISOString();
    } else {
      this.state = clone(this.seedData);
      this.persist();
    }
  }

  persist() {
    const nowIso = new Date().toISOString();
    if (!this.dataFilePath) {
      this.lastSavedAt = nowIso;
      this.storageHealthy = true;
      return;
    }
    try {
      writeFileAtomic(this.dataFilePath, `${JSON.stringify(this.state, null, 2)}\n`);
      this.lastSavedAt = nowIso;
      this.storageHealthy = true;
    } catch (err) {
      this.storageHealthy = false;
      throw err;
    }
  }

  snapshot() {
    return clone(this.state);
  }

  nextId(counterKey, prefix) {
    const current = Number(this.state.counters[counterKey] || 1);
    this.state.counters[counterKey] = current + 1;
    return `${prefix}-${current}`;
  }

  recordActivity(type, entityId, message, timestamp = new Date().toISOString()) {
    const entry = {
      id: this.nextId('activity', 'ACT'),
      type,
      entityId,
      message,
      timestamp,
    };
    this.state.activity.unshift(entry);
    if (this.state.activity.length > 150) {
      this.state.activity = this.state.activity.slice(0, 150);
    }
    return entry;
  }

  mutate(fn) {
    const backup = clone(this.state);
    try {
      const result = fn(this.state);
      this.persist();
      return result;
    } catch (err) {
      this.state = backup;
      throw err;
    }
  }

  reset() {
    this.state = clone(this.seedData);
    this.recordActivity(
      'demo_reset',
      'SYSTEM',
      'Demo dataset reset to the original synthetic seed baseline.'
    );
    this.persist();
    return this.snapshot();
  }

  health() {
    return {
      mode: this.dataFilePath ? 'file-backed-json' : 'in-memory',
      storageHealthy: this.storageHealthy,
      lastSavedAt: this.lastSavedAt,
      counts: {
        jobs: this.state.jobs.length,
        candidates: this.state.candidates.length,
        interviews: this.state.interviews.length,
        notes: this.state.notes.length,
        activity: this.state.activity.length,
      },
    };
  }
}
