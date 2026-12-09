require('../lib/loadEnv');
const { setTimeout: delay } = require('node:timers/promises');
const prisma = require('../db/prisma');
const { importRegister, coverage } = require('../studio/importer');
const { synchronizeHistory, historicalTick } = require('../studio/jobs');

async function main() {
  const [task, first, second] = process.argv.slice(2);
  if (task === 'coverage') return console.log(JSON.stringify(await coverage(prisma), null, 2));
  if (!['sync', 'import', 'register', 'worker'].includes(task)) {
    throw new Error('Usage: studio.js coverage | import <zip> | sync [full|ipl|t20|daily|weekly] | register <people.csv> <venues.csv> | worker');
  }
  const target = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) throw new Error('Studio data commands require a local DB URL.');
  if (task === 'register') {
    if (!first || !second) throw new Error('Provide people.csv and venues.csv.');
    await importRegister(prisma, { player: first, venue: second });
    return console.log('Cricsheet Register imported.');
  }
  if (task === 'worker') {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    while (!controller.signal.aborted) {
      try {
        const status = await historicalTick(prisma);
        if (status.status !== 'up-to-date') console.log(status);
      } catch (error) {
        console.error('Studio sync:', error.code || error.name);
      }
      await delay(15 * 60 * 1000, null, { signal: controller.signal }).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
    return;
  }
  if (task === 'import' && !first) throw new Error('Provide a Cricsheet ZIP path.');
  const options = task === 'import' ? { archive: first } : { preset: first || 'daily' };
  const result = await synchronizeHistory(prisma, { ...options, progress: report => console.log(report) });
  console.log(JSON.stringify(result, null, 2));
  if (result.failed) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.code || error.message);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
  process.exit(process.exitCode || 0);
});
