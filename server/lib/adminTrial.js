const { PAID_PLAN_SLUGS, getTrialConfig } = require('./subscriptionAccess');
const { validateTrialDuration, getTrialExpiresAt } = require('./trialConfig');

function rejectGrant(message, status = 400) {
  throw Object.assign(new Error(message), { grantStatus: status });
}

async function grantAdminTrial(prisma, { role, userId, body = {}, now = new Date() }) {
  const bulk = userId === null;
  if (!bulk && (!Number.isSafeInteger(userId) || userId < 1)) rejectGrant('Invalid user id');
  const superAdmin = role === 'superadmin';
  if (!superAdmin && (bulk || role !== 'admin')) rejectGrant('Superadmin required', 403);
  const cfg = !superAdmin || body.durationMinutes === undefined ? await getTrialConfig(prisma) : null;
  if (!superAdmin && !cfg.enabled) rejectGrant('Automatic trials are off. Ask a superadmin to grant a trial.', 403);
  const { planSlug = 'pro', durationMinutes = cfg.minutes, replaceTrial = false } = body;
  if (!PAID_PLAN_SLUGS.includes(planSlug)) rejectGrant('Choose Lite or Pro');
  if (!Number.isInteger(durationMinutes)) rejectGrant('Enter a whole number of minutes');
  const duration = validateTrialDuration(durationMinutes, 'minutes');
  if (!duration.ok) rejectGrant(duration.message);
  if (!superAdmin && (planSlug !== 'pro' || durationMinutes !== cfg.minutes || replaceTrial)) {
    rejectGrant('Custom trials require a superadmin', 403);
  }
  const replace = !bulk && replaceTrial === true;
  const expiresAt = getTrialExpiresAt(now, durationMinutes);
  return prisma.$transaction(async tx => {
    const plan = await tx.subscriptionPlan.findUnique({ where: { slug: planSlug } });
    if (!plan) rejectGrant('Selected plan is unavailable');
    const eligible = {
      role: 'user', status: 'active', queuedPlanId: null, queuedPlanSlug: null, queuedStatus: null,
      ...(bulk ? {} : { id: userId }),
      OR: [
        { subPlanSlug: 'free' },
        { subPlanSlug: { in: [...PAID_PLAN_SLUGS, 'trial'] }, subExpiresAt: { lte: now } },
        ...(replace ? [{ subPlanSlug: 'trial' }] : []),
      ],
      subscriptions: { none: {
        status: 'active', expiresAt: { gt: now },
        ...(replace ? { planSlug: { not: 'trial' } } : {}),
      } },
    };
    const users = await tx.user.findMany({
      where: eligible, select: { id: true },
    });
    if (!users.length && !bulk) rejectGrant('Account unavailable, inactive or already on a plan. Refresh the user list.', 409);
    // Keep each SQL statement bounded while committing the entire grant atomically.
    for (let i = 0; i < users.length; i += 500) {
      const ids = users.slice(i, i + 500).map(user => user.id);
      const changed = await tx.user.updateMany({
        where: { ...eligible, id: { in: ids } },
        data: {
          subPlanId: plan.id, subPlanSlug: 'trial', subStatus: 'active',
          subStartedAt: now, subExpiresAt: expiresAt, subAutoRenew: false,
        },
      });
      if (changed.count !== ids.length) rejectGrant('Plans changed during the grant. Refresh and retry.', 409);
      await tx.userSubscription.updateMany({
        where: { userId: { in: ids }, status: 'active', OR: [
          { expiresAt: { lte: now } }, ...(replace ? [{ planSlug: 'trial' }] : []),
        ] },
        data: { status: 'expired', cancelledAt: now, cancelReason: 'Admin trial grant' },
      });
      const created = await tx.userSubscription.createMany({
        data: ids.map(id => ({
          userId: id, planId: plan.id, planSlug: 'trial', amount: 0, startedAt: now,
          expiresAt, billingCycle: 'trial', paymentStatus: 'completed', paymentMethod: 'trial',
          paidAt: now, status: 'active',
        })),
      });
      if (created.count !== ids.length) throw new Error('Trial history count mismatch');
    }
    return { eligible: users.length, granted: users.length, planSlug, durationMinutes, expiresAt };
  }, { timeout: 30000 });
}

module.exports = { grantAdminTrial };
