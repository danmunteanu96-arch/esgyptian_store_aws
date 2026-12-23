const { copyFileSync } = require('node:fs');
const { join } = require('node:path');

// Keep the manifest and lockfile beside the compiled entry point for npm ci.
const root = join(__dirname, '..');
for (const name of ['package.json', 'package-lock.json']) {
  copyFileSync(join(root, name), join(root, 'dist', 'lambda', name));
}
