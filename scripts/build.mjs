
    

 
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

const pkg = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')
);

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function collectFiles(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      files.push(
        path.relative(baseDir, full).replace(/\\/g, '/')
      );
    }
  }

  return files.sort();
}

// Clean production directory
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// Copy frontend files to dist root
const publicDir = path.join(srcDir, 'public');

if (!fs.existsSync(publicDir)) {
  throw new Error('src/public directory not found');
}

fs.cpSync(publicDir, distDir, { recursive: true });

// Copy backend and data folders
for (const subdir of ['server', 'data']) {
  const from = path.join(srcDir, subdir);
  const to = path.join(distDir, subdir);

  if (fs.existsSync(from)) {
    fs.cpSync(from, to, { recursive: true });
  }
}

// Ensure frontend entry point exists
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('Frontend index.html not found in src/public');
}

// Generate SHA-256 manifest
const files = collectFiles(distDir);

const artifacts = files.map((relPath) => {
  const fullPath = path.join(distDir, relPath);
  const buf = fs.readFileSync(fullPath);

  return {
    path: relPath,
    bytes: buf.length,
    sha256: sha256(buf),
  };
});

const manifest = {
  name: pkg.name,
  version: pkg.version,
  license: pkg.license,
  builtAt: new Date().toISOString(),
  nodeVersion: process.version,
  externalRuntimeDependencies: 0,
  totalFiles: artifacts.length,
  totalBytes: artifacts.reduce(
    (acc, item) => acc + item.bytes, 0
  ),
  artifacts,
};

fs.writeFileSync(
  path.join(distDir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8'
);

console.log(
  `Built ${manifest.name} v${manifest.version} -> dist/ ` +
  `(${manifest.totalFiles} files, ${manifest.totalBytes} bytes)`
);
