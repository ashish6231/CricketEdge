// Limits apply to one Node process. Render supplies RENDER even if NODE_ENV
// is not set in the service's environment.
function poolSize(env) {
  const production = env.NODE_ENV === 'production' || env.RENDER === 'true';
  const requested = Number.parseInt(env.DB_POOL_SIZE, 10);
  const limit = requested || (production ? 3 : 4);
  return Math.max(1, Math.min(production ? 3 : 50, limit));
}

module.exports = { poolSize };
