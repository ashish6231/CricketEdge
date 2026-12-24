const express = require('express');
const router = express.Router();
router.use(require('./subscriptionPayments').userRouter);
const { verifyToken } = require('../middleware/auth');
const prisma = require('../db/prisma');
const { publicCache } = require('../lib/readCache');
const {
  resolveTrialPlan,
  getTrialMinutesLeft,
  isActiveTrial,
  refreshUserSubscriptionState,
  PAID_PLAN_SLUGS,
} = require('../lib/subscriptionAccess');

// GET /api/subscription/plans
router.get('/plans', async (req, res) => {
  try {
    const plans = await publicCache.remember('active-plans',()=>prisma.subscriptionPlan.findMany({
      where: { isActive: true, slug: { in: [...PAID_PLAN_SLUGS] } },
      orderBy: { displayOrder: 'asc' },
    }));
    if (!plans.length) return res.status(404).json({ success: false, message: 'Plans not available' });
    res.json({ success: true, data: plans });
  } catch (err) {
    console.error('Subscription plans load failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load subscription plans' });
  }
});

// GET /api/subscription/my
router.get('/my', verifyToken, async (req, res) => {
  try {
    let user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        subPlanId: true, subPlanSlug: true, subStatus: true, subStartedAt: true, subExpiresAt: true, subAutoRenew: true,
        queuedPlanSlug: true, queuedBillingCycle: true, queuedAmount: true, queuedStatus: true, queuedPurchasedAt: true,
        name: true, email: true, role: true
      }
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    user = await refreshUserSubscriptionState(prisma, req.user.userId) || user;
    const history = await prisma.userSubscription.findMany({
      where: { userId: req.user.userId },
      orderBy: { createdAt: 'desc' },
      take: 5
    });
    res.json({
      success: true,
      subscription: {
        trialPlanSlug: await resolveTrialPlan(prisma, user),
        planSlug: user.subPlanSlug, status: user.subStatus, startedAt: user.subStartedAt,
        expiresAt: user.subExpiresAt, autoRenew: user.subAutoRenew,
        isTrial: isActiveTrial(user), trialMinutesLeft: getTrialMinutesLeft(user),
      },
      queuedSubscription: user.queuedPlanSlug ? { planSlug: user.queuedPlanSlug, billingCycle: user.queuedBillingCycle, amount: user.queuedAmount, status: user.queuedStatus, purchasedAt: user.queuedPurchasedAt } : null,
      history
    });
  } catch (err) {
    console.error('Subscription /my failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load subscription details' });
  }
});

// GET /api/subscription/check-expiry
router.get('/check-expiry', verifyToken, async (req, res) => {
  try {
    let user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { subPlanSlug: true, subStatus: true, subExpiresAt: true, queuedPlanSlug: true, queuedStatus: true, role: true }
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    user = await refreshUserSubscriptionState(prisma, req.user.userId) || user;

    const now = new Date();
    const expiresAt = user.subExpiresAt ? new Date(user.subExpiresAt) : null;

    if (user.subPlanSlug === 'trial' && expiresAt) {
      const daysLeft = Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24));
      return res.json({
        success: true,
        isTrial: true,
        expiresSoon: daysLeft <= 3 && daysLeft >= 0,
        daysLeft: daysLeft > 0 ? daysLeft : 0,
        expiresAt,
        queued: false,
      });
    }

    if (!expiresAt || !PAID_PLAN_SLUGS.includes(user.subPlanSlug))
      return res.json({ success: true, expiresSoon: false, daysLeft: null, queued: false, isTrial: false });

    const daysLeft = Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24));
    res.json({
      success: true,
      expiresSoon: daysLeft <= 3 && daysLeft >= 0,
      daysLeft: daysLeft > 0 ? daysLeft : 0,
      expiresAt,
      queued: user.queuedPlanSlug && user.queuedStatus === 'pending',
      queuedDetails: user.queuedPlanSlug ? { planSlug: user.queuedPlanSlug, status: user.queuedStatus } : null
    });
  } catch (err) {
    console.error('Subscription /check-expiry failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to check subscription expiry' });
  }
});

module.exports = router;
