const QUOTA_BACKOFF_MS = 60_000;
const nextQuotaDelay = delay => Math.min(delay * 2, 300_000);

function isConnectionQuota(error) {
  for (const cause of [error, error?.cause, error?.meta?.driverAdapterError?.cause]) {
    if (cause?.code === 'DB_CONNECTION_QUOTA') return true;
    if (Number(cause?.errno ?? cause?.originalCode) === 1226 &&
        /\bmax_connections_per_hour\b/i.test(cause.message ?? cause.originalMessage)) return true;
  }
  return false;
}

function quotaError() {
  const error = new Error('Database temporarily unavailable');
  error.code = 'DB_CONNECTION_QUOTA';
  return error;
}

function connectionQuotaGuard(pool) {
  let retryAt = 0;
  let delay = QUOTA_BACKOFF_MS;
  const blocked = () => Date.now() < retryAt && pool.totalConnections() === 0;

  // Prisma reports the outer pool timeout (45028). Only the driver's cause
  // distinguishes an hourly quota from a busy pool or a network interruption.
  pool.on('error', error => {
    if (!isConnectionQuota(error) || Date.now() < retryAt) return;
    retryAt = Date.now() + delay;
    // The raw server message includes the database username.
    console.error(`MariaDB 1226: max_connections_per_hour reached. Pausing queries for ${delay / 1000}s if the pool is empty.`);
    delay = nextQuotaDelay(delay);
  });
  pool.on('connection', () => {
    retryAt = 0;
    delay = QUOTA_BACKOFF_MS;
  });

  return {
    query: {
      $allOperations({ args, query }) {
        // The quota only blocks opening sessions. Keep using existing ones.
        if (blocked()) throw quotaError();
        const result = query(args);
        if (typeof result?.catch !== 'function') return result;
        return result.catch(error => {
          // The first query may already be waiting when the pool reports 1226.
          if (isConnectionQuota(error) || (blocked() && isPoolUnavailable(error))) {
            throw quotaError();
          }
          throw error;
        });
      },
    },
  };
}

function isPoolUnavailable(error) {
  return isConnectionQuota(error)
    || error?.code === 'ER_GET_CONNECTION_TIMEOUT'
    || String(error?.meta?.code) === '45028'
    || String(error?.meta?.driverAdapterError?.cause?.originalCode) === '45028';
}

module.exports = { connectionQuotaGuard, isConnectionQuota, isPoolUnavailable, QUOTA_BACKOFF_MS, nextQuotaDelay };
