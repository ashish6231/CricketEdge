const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

function readEnv(file) {
  try {
    return dotenv.parse(fs.readFileSync(file));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

// Select the database before making any connections. Never change targets
// because a query failed, or override an explicitly configured deployment.
function loadEnvironment(env = process.env, root = path.join(__dirname, '..')) {
  const base = readEnv(path.join(root, '.env'));
  const local = env.CRICEDGE_USE_LOCAL_DB === 'true';
  if (local && (env.NODE_ENV ?? base.NODE_ENV) === 'production') {
    throw new Error('Local database mode is disabled in production.');
  }
  const overrides = local ? readEnv(path.join(root, '.env.local')) : {};
  if (local) {
    const url = overrides.DATABASE_URL;
    let valid = false;
    try {
      const target = new URL(url);
      valid = target.protocol === 'mysql:' && ['127.0.0.1', 'localhost'].includes(target.hostname)
        && target.pathname.length > 1 && (!overrides.DIRECT_URL || overrides.DIRECT_URL === url);
    } catch { /* Fail closed without including credentials in the error. */ }
    if (!valid) throw new Error('Expected a local MySQL DATABASE_URL and matching DIRECT_URL in server/.env.local');
    if ([env.DATABASE_URL, env.DIRECT_URL].some(value => value !== undefined && value !== url)) {
      throw new Error('Unset conflicting DATABASE_URL and DIRECT_URL before starting locally.');
    }
    // Never inherit a remote direct connection from .env for local Prisma commands.
    overrides.DIRECT_URL = url;
  }
  for (const [key, value] of Object.entries({ ...base, ...overrides })) {
    if (env[key] === undefined) env[key] = value;
  }
  return { local };
}

module.exports = { loadEnvironment };
