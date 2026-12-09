function studioAvailable(env = process.env) {
  if (env.STUDIO_ENABLED === 'false') return false;
  if (env.STUDIO_ENABLED === 'true') return true;
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.DATABASE_URL).hostname);
  } catch {
    return false;
  }
}

module.exports = { studioAvailable };
