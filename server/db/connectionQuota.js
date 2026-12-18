const QUOTA_BACKOFF_MS = 60_000;

function connectionQuotaGuard(pool) {
  let retryAt = 0;

  // Prisma reports the outer pool timeout (45028). Only the driver's cause
  // distinguishes an hourly quota from a busy pool or a network interruption.
  pool.on('error', error => {
    const cause = error.cause;
    if (cause?.errno !== 1226 || !/\bmax_connections_per_hour\b/i.test(cause.message)) return;
    if (Date.now() < retryAt) return;
    retryAt = Date.now() + QUOTA_BACKOFF_MS;
    // The raw server message includes the database username.
    console.error('MariaDB 1226: max_connections_per_hour reached. Pausing queries for 60s if the pool is empty.');
  });
  pool.on('connection', () => { retryAt = 0; });

  return {
    query: {
      $allOperations({ args, query }) {
        // The quota only blocks opening sessions. Keep using existing ones.
        if (Date.now() < retryAt && pool.totalConnections() === 0) {
          const error = new Error('Database temporarily unavailable');
          error.code = 'DB_CONNECTION_QUOTA';
          throw error;
        }
        return query(args);
      },
    },
  };
}

function isPoolUnavailable(error) {
  return error?.code === 'DB_CONNECTION_QUOTA'
    || error?.code === 'ER_GET_CONNECTION_TIMEOUT'
    || error?.meta?.driverAdapterError?.cause?.originalCode === '45028';
}

module.exports = { connectionQuotaGuard, isPoolUnavailable };
