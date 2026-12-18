const { setTimeout: sleep } = require('node:timers/promises');
const { isConnectionQuota, QUOTA_BACKOFF_MS, nextQuotaDelay } = require('../db/connectionQuota');

// Do not accept requests before the required payment table is ready.
// Keep one process alive so a provider quota cannot trigger a restart loop.
async function prepareDatabase(prisma, migrate, wait = sleep) {
  let delay = QUOTA_BACKOFF_MS;
  for (;;) {
    try {
      await prisma.$connect();
      await migrate(prisma);
      return;
    } catch (error) {
      if (!isConnectionQuota(error)) throw error;
      console.warn(`Database hourly connection limit reached. Startup will retry in ${delay / 1000}s. No restart needed.`);
      if (delay === QUOTA_BACKOFF_MS && process.env.NODE_ENV !== 'production' && require('node:fs').existsSync(require('node:path').join(__dirname, '../.env.local'))) {
        console.warn('For the separate local MySQL database, stop this process and run npm run start:local.');
      }
      await wait(delay);
      delay = nextQuotaDelay(delay);
    }
  }
}

if (require.main === module) {
  const { local } = require('../config/runtime');
  const prisma = require('../db/prisma');
  const { migrateSubscriptionPayments } = require('./migrate_subscription_payments');
  if (local) console.log('Using local MySQL from server/.env.local. Staging data is separate.');
  prepareDatabase(prisma, migrateSubscriptionPayments).then(() => {
    console.log('Subscription payment requests ready');
    require('../index');
  }, async error => {
    console.error('Database startup failed:', error.code || error.name);
    await prisma.$disconnect().catch(() => {});
    process.exitCode = 1;
  });
}

module.exports = { prepareDatabase };
