// Reuse the build output on restarts. Fresh installs and schema edits still
// generate before the API imports @prisma/client.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function needsGeneration(root) {
  const generated = path.join(root, 'node_modules/.prisma/client');
  try {
    const client = JSON.parse(fs.readFileSync(path.join(generated, 'package.json'), 'utf8'));
    return client.version !== require('@prisma/client/package.json').version
      || !fs.existsSync(path.join(generated, 'index.js'))
      || !fs.existsSync(path.join(generated, 'default.js'))
      || fs.statSync(path.join(root, 'prisma/schema.prisma')).mtimeMs >
         fs.statSync(path.join(generated, 'schema.prisma')).mtimeMs;
  } catch {
    return true;
  }
}

if (require.main === module && needsGeneration(path.join(__dirname, '..'))) {
  const cli = path.join(path.dirname(require.resolve('prisma/package.json')), require('prisma/package.json').bin.prisma);
  execFileSync(process.execPath, [cli, 'generate'], { stdio: 'inherit' });
}

module.exports = { needsGeneration };
