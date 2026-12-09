const { join } = require('node:path');
const { config } = require('dotenv');

config({ path: join(__dirname, '..', '.env') });

if (process.env.NODE_ENV !== 'production') {
  for (const key of ['INGESTION_ENABLED', 'SEED_DATABASE', 'ACCOUNT_JOBS_ENABLED', 'TLL_AUTO_LOGIN_ENABLED', 'STUDIO_JOBS_ENABLED']) {
    const localValue = process.env[`LOCAL_${key}`];
    if (localValue !== undefined) process.env[key] ??= localValue;
  }
}
