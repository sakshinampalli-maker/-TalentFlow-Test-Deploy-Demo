import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTalentFlowServer } from './app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function resolvePackageVersion() {
  const pkgCandidates = [
    path.join(rootDir, 'manifest.json'),
    path.join(rootDir, '..', 'package.json'),
    path.join(rootDir, 'package.json'),
  ];
  for (const candidate of pkgCandidates) {
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (parsed.version) return String(parsed.version);
      } catch {
        // Ignore fallback lookup errors.
      }
    }
  }
  return '1.0.0';
}

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4173);
const NODE_ENV = process.env.NODE_ENV || 'production';
const DATA_FILE = process.env.DATA_FILE
  ? path.resolve(process.env.DATA_FILE)
  : path.resolve(process.cwd(), 'runtime', 'demo-state.json');
const ENABLE_DEMO_RESET =
  process.env.ENABLE_DEMO_RESET !== undefined
    ? process.env.ENABLE_DEMO_RESET.toLowerCase() === 'true'
    : NODE_ENV !== 'strict-production';
const ENABLE_REQUEST_LOGS =
  process.env.ENABLE_REQUEST_LOGS !== undefined
    ? process.env.ENABLE_REQUEST_LOGS.toLowerCase() === 'true'
    : true;

const publicDir = fs.existsSync(path.join(rootDir, 'public', 'index.html'))
  ? path.join(rootDir, 'public')
  : rootDir;
const seedPath = path.join(rootDir, 'data', 'seed.json');

const { server } = createTalentFlowServer({
  publicDir,
  seedPath,
  dataFilePath: DATA_FILE,
  enableDemoReset: ENABLE_DEMO_RESET,
  enableRequestLogs: ENABLE_REQUEST_LOGS,
  version: resolvePackageVersion(),
});

server.listen(PORT, HOST, () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : PORT;
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: 'server_started',
      url: `http://${HOST}:${port}`,
      env: NODE_ENV,
      dataFile: DATA_FILE,
      enableDemoReset: ENABLE_DEMO_RESET,
    })
  );
});

function shutdown(signal) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_stopping', signal }));
  server.close(() => {
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_stopped' }));
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
