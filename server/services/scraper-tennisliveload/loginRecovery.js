const KEY = 'TENNIS_LOGIN_RECOVERY';
const ATTEMPT_DELAY_MS = 60 * 1000;
const DAILY_LIMIT_FALLBACK_MS = 24 * 60 * 60 * 1000;

function getRateLimitRetryAt(retryAfter, now = Date.now(), fallbackMs = DAILY_LIMIT_FALLBACK_MS) {
  const header = String(retryAfter ?? '').trim();
  const retryAt = /^\d+$/.test(header)
    ? now + Number(header) * 1000
    : Date.parse(header);
  return Number.isFinite(new Date(retryAt).getTime()) && retryAt > now
    ? retryAt
    : now + fallbackMs;
}

function getLoginRetryAfter(headers, now = Date.now()) {
  const retryAfter = headers?.['retry-after'];
  if (getRateLimitRetryAt(retryAfter, now, 0) > now) return retryAfter;
  // Other providers/proxies may give a relative reset in seconds or a Unix timestamp.
  const seconds = Number(headers?.['ratelimit-reset']);
  if (Number.isSafeInteger(seconds) && seconds > 0) return seconds;
  const reset = Number(headers?.['x-ratelimit-reset']);
  const resetMs = reset < 1e12 ? reset * 1000 : reset;
  if (Number.isFinite(resetMs) && resetMs > now) return Math.ceil((resetMs - now) / 1000);
}

function createLoginRecoveryStore(settings) {
  const readRow = () => settings.findUnique({ where: { key: KEY } });
  return {
    async read() {
      return (await readRow())?.value ?? null;
    },

    async claim(now = Date.now()) {
      const current = await readRow();
      if (current?.value?.retryAt > now) return { state: current.value };

      // Compare against the previous row revision so only one replica can send a login.
      const revision = new Date(Math.max(now, (current?.updatedAt?.getTime() ?? 0) + 1));
      const value = { retryAt: now + ATTEMPT_DELAY_MS, lastAttemptAt: now, rateLimited: false };
      if (current) {
        const { count } = await settings.updateMany({
          where: { key: KEY, updatedAt: current.updatedAt },
          data: { value, updatedAt: revision },
        });
        if (count === 0) return { state: (await readRow())?.value ?? null };
      } else {
        try {
          await settings.create({
            data: {
              key: KEY, value, updatedAt: revision, category: 'scraper', isPublic: false,
              description: 'Shared upstream login retry window',
            },
          });
        } catch (error) {
          if (error.code !== 'P2002') throw error;
          return { state: (await readRow())?.value ?? null };
        }
      }
      return { state: value, revision };
    },

    async saveFailure(revision, value) {
      // A delayed error must not replace the status of a later login attempt.
      await settings.updateMany({ where: { key: KEY, updatedAt: revision }, data: { value } });
    },
  };
}

module.exports = { createLoginRecoveryStore, getRateLimitRetryAt, getLoginRetryAfter };
