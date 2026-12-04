const { PAID_PLAN_SLUGS } = require('./subscriptionAccess');

const ALLOWED_ADMIN_PLAN_SLUGS = Object.freeze(['free', 'trial', ...PAID_PLAN_SLUGS]);
const MAX_MONTHS = 120;
const MAX_TRIAL_MINUTES = 525600;

/**
 * Validate and compute target subscription details for PATCH /admin/users/:id/plan.
 * Supports 'free', 'trial' (minutes-based), and paid plans ('lite', 'pro').
 */
function resolveAdminPlanUpdate({ planSlug, durationMonths, durationMinutes, before, now = new Date() }) {
  if (!ALLOWED_ADMIN_PLAN_SLUGS.includes(planSlug)) {
    return { ok: false, status: 400, message: `planSlug must be one of: ${ALLOWED_ADMIN_PLAN_SLUGS.join(', ')}` };
  }

  if (planSlug === 'free') {
    return {
      ok: true,
      planSlug: 'free',
      lookupPlanSlug: 'free',
      expiresAt: null,
      billingCycle: 'monthly',
      paymentMethod: 'wallet',
      createSubscription: false,
    };
  }

  if (planSlug === 'trial') {
    const minutes = durationMinutes == null ? 30 : Number(durationMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TRIAL_MINUTES) {
      return { ok: false, status: 400, message: `Trial duration must be 1 to ${MAX_TRIAL_MINUTES} minutes` };
    }
    return {
      ok: true,
      planSlug: 'trial',
      lookupPlanSlug: 'pro',
      expiresAt: new Date(now.getTime() + minutes * 60 * 1000),
      billingCycle: 'trial',
      paymentMethod: 'trial',
      createSubscription: true,
    };
  }

  const months = durationMonths == null ? 1 : Number(durationMonths);
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) {
    return { ok: false, status: 400, message: `Duration must be 1 to ${MAX_MONTHS} months` };
  }

  const hasActiveSamePlan = before?.subPlanSlug === planSlug && before?.subExpiresAt && new Date(before.subExpiresAt) > now;
  const base = hasActiveSamePlan ? new Date(before.subExpiresAt) : now;
  const expiresAt = new Date(base);
  expiresAt.setMonth(expiresAt.getMonth() + months);

  return {
    ok: true,
    planSlug,
    lookupPlanSlug: planSlug,
    expiresAt,
    billingCycle: months === 12 ? 'yearly' : 'monthly',
    paymentMethod: 'wallet',
    createSubscription: true,
  };
}

module.exports = { ALLOWED_ADMIN_PLAN_SLUGS, resolveAdminPlanUpdate };
