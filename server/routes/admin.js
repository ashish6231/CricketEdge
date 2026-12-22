const { pagination } = require('../lib/pagination');
const { userSearchWhere } = require('../lib/prismaSearch');
const { publicCache } = require('../lib/readCache');
const { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } = require('../shared/accountEmail.mjs');
const express = require('express');
const router = express.Router();
router.use(require('./subscriptionPayments').adminRouter);
const { requireAdmin, requireSuperAdmin, requireRight } = require('../middleware/admin');
const { loadSales, paymentDates } = require('../lib/adminSales');
const { PERMISSION_MATRIX, PREFIX, effectiveRights, rightsKey, saveRights, validRights } = require('../lib/adminPermissions');
const prisma = require('../db/prisma');
const tossPrediction = require('../lib/tossPrediction');
const cricketPrediction = require('../services/firstCricketPrediction');
const { grantTrialIfEligible, grantTrialToAllEligible, grantTrialToNewUser, getTrialConfig, PAID_PLAN_SLUGS } = require('../lib/subscriptionAccess');
const { validateTrialSetting, validateTrialDuration, TRIAL_SETTING_KEYS } = require('../lib/trialConfig');
const { sanitizeUserRecord, clearAuthCache } = require('../middleware/auth');
const { validateAdminPasswordChange } = require('../lib/adminUserPassword');
const { resolveAdminPlanUpdate } = require('../lib/adminUserPlan');
const socketService = require('../services/socketService');
const trialKeys = new Set(Object.values(TRIAL_SETTING_KEYS));
const {
  SIGNUP_MODE_KEY,
  LEGACY_SIGNUP_KEY,
  validateSignupModeValue,
  SITE_MODE_KEY,
  validateSiteModeValue,
  invalidateSiteSettingsCache,
} = require('../lib/siteSettings');


function parseUserId(raw) {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 && String(raw).trim() === String(id) ? id : null;
}

function finiteNonNegativeNumber(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function validOptionalDate(val) {
  if (val == null || val === '') return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function lapsedProWhere(extra = {}) {
  const now = new Date();
  return {
    role: 'user',
    subscriptions: {
      some: { planSlug: { in: [...PAID_PLAN_SLUGS] }, paymentStatus: 'completed' },
    },
    NOT: {
      AND: [
        { subPlanSlug: { in: [...PAID_PLAN_SLUGS] } },
        { subStatus: 'active' },
        { subExpiresAt: { gt: now } },
      ],
    },
    ...extra,
  };
}

async function fetchLapsedUsers({ page = 1, limit = 20, search = '', status = '' }) {
  const {page:safePage,limit:safeLimit,skip} = pagination({page,limit});
  const extra = {};
  const searchWhere = userSearchWhere(search);
  if (searchWhere) Object.assign(extra, searchWhere);
  if (['active', 'banned', 'suspended'].includes(status)) extra.status = status;
  const where = lapsedProWhere(extra);

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { subExpiresAt: 'desc' },
      skip,
      take: safeLimit,
      select: {
        id: true, name: true, email: true, role: true, status: true,
        subPlanSlug: true, subStatus: true, subExpiresAt: true, createdAt: true,
        subscriptions: {
          where: { planSlug: { in: [...PAID_PLAN_SLUGS] }, paymentStatus: 'completed' },
          orderBy: { expiresAt: 'desc' },
          take: 1,
          select: { expiresAt: true, paidAt: true, amount: true, billingCycle: true, paymentMethod: true },
        },
      },
    }),
    prisma.user.count({ where }),
  ]);

  const userIds = users.map(u => u.id);
  const purchaseCounts = userIds.length
    ? await prisma.userSubscription.groupBy({
        by: ['userId'],
        where: { userId: { in: userIds }, planSlug: { in: [...PAID_PLAN_SLUGS] }, paymentStatus: 'completed' },
        _count: { id: true },
      })
    : [];
  const countMap = Object.fromEntries(purchaseCounts.map(c => [c.userId, c._count.id]));

  const data = users.map(({ subscriptions, ...u }) => ({
    ...u,
    lastProSub: subscriptions[0] || null,
    proPurchaseCount: countMap[u.id] || 0,
  }));

  return { data, pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } };
}

async function auditLog(admin, action, targetType, targetId, targetIdentifier, changes, reason, req) {
  try {
    await prisma.adminAuditLog.create({
      data: {
        adminId: admin.userId, adminEmail: admin.email,
        action, targetType, targetId, targetIdentifier: targetIdentifier || '',
        changesBefore: changes?.before ?? null, changesAfter: changes?.after ?? null,
        reason: reason || '', ipAddress: req.ip || '', userAgent: req.headers['user-agent'] || ''
      }
    });
  } catch (e) {
    console.error('Audit log failed:', e.message);
  }
}

// ==================== DASHBOARD ====================
router.get('/dashboard', requireAdmin, async (req, res) => {
  try {
    const [totalUsers, proSubscribers, lapsedProUsers, trialUsers, freeUsers, activeUsers, bannedUsers, recentUsers, sales, pendingPayments, expiringSoon] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { subPlanSlug: { in: [...PAID_PLAN_SLUGS] }, subStatus: 'active', subExpiresAt: { gt: new Date() } } }),
      prisma.user.count({ where: lapsedProWhere() }),
      prisma.user.count({ where: { subPlanSlug: 'trial', subStatus: 'active', subExpiresAt: { gt: new Date() } } }),
      prisma.user.count({ where: { subPlanSlug: 'free' } }),
      prisma.user.count({ where: { status: 'active' } }),
      prisma.user.count({ where: { status: 'banned' } }),
      req.rights.includes('users') ? prisma.user.findMany({
        orderBy: { createdAt: 'desc' }, take: 5,
        select: { id: true, name: true, email: true, role: true, status: true, subPlanSlug: true, subStatus: true, subExpiresAt: true, createdAt: true }
      }) : [],
      loadSales(prisma, PAID_PLAN_SLUGS, req.rights.includes('reports')),
      req.user.role === 'superadmin' ? prisma.subscriptionPaymentRequest.count({ where: { status: 'pending' } }) : null,
      prisma.user.count({ where: { subPlanSlug: { in: [...PAID_PLAN_SLUGS] }, subStatus: 'active',
        subExpiresAt: { gt: new Date(), lte: new Date(Date.now() + 7 * 86400000) } } }),
    ]);
    res.json({ success: true, data: { sales, pendingPayments, expiringSoon, stats: { totalUsers, proSubscribers, lapsedProUsers, trialUsers, freeUsers, activeUsers, bannedUsers }, recent: { users: recentUsers } } });
  } catch (err) {
    console.error('Admin dashboard query failed:', err.code || err.name);
    res.status(500).json({ success: false, message: 'Unable to load the admin dashboard. Please try again.' });
  }
});

// ==================== USERS ====================
router.get('/users', requireRight('users'), async (req, res) => {
  try {
    if (req.query.segment === 'lapsed') {
      if (!req.rights.includes('history')) return res.status(403).json({ success: false, message: 'Subscription history access required' });
      const result = await fetchLapsedUsers(req.query);
      return res.json({ success: true, ...result });
    }

    const { page = 1, limit = 20, search = '', role = '', status = '', plan = '' } = req.query;
    const {page:safePage,limit:safeLimit,skip} = pagination({page,limit});
    const where = {};
    const searchWhere = userSearchWhere(search);
    if (searchWhere) Object.assign(where, searchWhere);
    if (['user', 'admin', 'superadmin'].includes(role)) where.role = role;
    if (['active', 'banned', 'suspended'].includes(status)) where.status = status;
    if (plan === 'paid') Object.assign(where, {
      subPlanSlug: { in: [...PAID_PLAN_SLUGS] }, subStatus: 'active', subExpiresAt: { gt: new Date() },
    });
    else if (['free', 'trial', ...PAID_PLAN_SLUGS].includes(plan)) where.subPlanSlug = plan;

    const orderBy = plan === 'paid' || plan === 'pro' ? { subExpiresAt: 'asc' } : { createdAt: 'desc' };

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where, orderBy,
        skip, take: safeLimit,
        select: { id: true, name: true, email: true, role: true, status: true, authProvider: true, subPlanSlug: true, subStatus: true, subExpiresAt: true, createdAt: true }
      }),
      prisma.user.count({ where })
    ]);
    res.json({ success: true, data: users, pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } });
  } catch (err) {
    console.error('Admin users query failed:', err.code || err.name);
    res.status(500).json({ success: false, message: 'Unable to load users. Please try again.' });
  }
});

router.post('/users', requireSuperAdmin, async (req, res) => {
  try {
    const bcrypt = require('bcryptjs');
    const { name, email: rawEmail, password } = req.body || {};
    const email = normalizeGmailEmail(rawEmail);
    if (typeof name !== 'string' || !name.trim() || !rawEmail || typeof password !== 'string' || !password)
      return res.status(400).json({ success: false, message: 'name, email and password required' });
    if (!email)
      return res.status(400).json({ success: false, message: GMAIL_REQUIRED_MESSAGE, code: 'GMAIL_REQUIRED' });
    if (password.length < 6 || password.length > 128)
      return res.status(400).json({ success: false, message: 'Password must be 6 to 128 characters' });

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ success: false, message: 'Email already registered' });

    const now = new Date();
    const hashed = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: {
        name: name.trim().slice(0, 120), email, password: hashed,
        authProvider: 'local', isVerified: true, role: 'user', status: 'active',
        subPlanSlug: 'free', subStatus: 'active', subStartedAt: now, subAutoRenew: false,
      },
    });

    const result = await grantTrialToNewUser(prisma, user.id, now);
    const freshUser = result.user || user;

    await auditLog(req.user, 'user_create', 'user', freshUser.id, freshUser.email, { after: { role: 'user' } }, 'User account created by superadmin', req);
    res.json({ success: true, data: sanitizeUserRecord(freshUser) });
  } catch (err) {
    console.error('Admin create user failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to create user' });
  }
});

// Alias for Former Pro tab (same handler as GET /users?segment=lapsed)
router.get('/lapsed-users', requireRight('history'), async (req, res) => {
  try {
    const result = await fetchLapsedUsers(req.query);
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Lapsed users query failed:', err.code || err.name);
    res.status(500).json({ success: false, message: 'Unable to load expired subscriptions. Please try again.' });
  }
});

router.get('/users/:id/subscriptions', requireRight('history'), async (req, res) => {
  try {
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const subscriptions = await prisma.userSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, planSlug: true, amount: true, currency: true, discountAmount: true, couponCode: true,
        startedAt: true, expiresAt: true, billingCycle: true, paymentStatus: true, paymentMethod: true,
        gatewayOrderId: true, gatewayPaymentId: true, paidAt: true, status: true,
        cancelledAt: true, cancelReason: true, createdAt: true,
      },
    });
    res.json({ success: true, data: { user, subscriptions } });
  } catch (err) {
    console.error('Admin user subscriptions query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load user subscriptions' });
  }
});

router.get('/users/:id', requireRight('users'), async (req, res) => {
  try {
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, status: true, subPlanSlug: true, subStatus: true, subExpiresAt: true, createdAt: true, avatar: true, phone: true, isVerified: true, lastLoginAt: true }
    });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const subscriptions = await prisma.userSubscription.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ success: true, data: { user, subscriptions } });
  } catch (err) {
    console.error('Admin user detail query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load user details' });
  }
});

router.patch('/users/:id/status', requireRight('moderate'), async (req, res) => {
  try {
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });
    const { status, reason } = req.body || {};
    if (!['active', 'banned', 'suspended'].includes(status))
      return res.status(400).json({ success: false, message: 'status must be active, banned, or suspended' });
    const before = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, role: true } });
    if (!before) return res.status(404).json({ success: false, message: 'User not found' });
    if (before.role === 'superadmin') return res.status(403).json({ success: false, message: 'Cannot modify a superadmin' });
    if (before.role === 'admin' && req.user.role !== 'superadmin') return res.status(403).json({ success: false, message: 'Only superadmin can modify an admin' });

    const revokeSession = status === 'banned' || status === 'suspended';
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        status,
        ...(revokeSession ? { activeToken: null } : {}),
      },
    });
    if (revokeSession) {
      clearAuthCache();
      require('./auth').clearMeCache();
      socketService.notifySessionReplaced(userId, null);
    }
    const action = status === 'banned' ? 'user_ban' : status === 'suspended' ? 'user_suspend' : 'user_unsuspend';
    await auditLog(req.user, action, 'user', user.id, user.email, { before: { status: before.status }, after: { status } }, reason, req);
    res.json({ success: true, data: sanitizeUserRecord(user) });
  } catch (err) {
    console.error('Admin user status update failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update user status' });
  }
});

router.patch('/users/:id/password', requireSuperAdmin, async (req, res) => {
  try {
    const bcrypt = require('bcryptjs');
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });

    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, role: true, authProvider: true },
    });
    const checked = validateAdminPasswordChange({ password: req.body?.password, target });
    if (!checked.ok) return res.status(checked.status).json({ success: false, message: checked.message });
    if (req.body.password.length > 128) return res.status(400).json({ success: false, message: 'Password must be at most 128 characters' });

    const hashed = await bcrypt.hash(req.body.password, 12);
    const user = await prisma.user.update({
      where: { id: userId },
      data: { password: hashed, activeToken: null },
    });
    clearAuthCache();
    require('./auth').clearMeCache();
    socketService.notifySessionReplaced(userId, null);

    await auditLog(
      req.user,
      'user_password_change',
      'user',
      user.id,
      user.email,
      { after: { passwordSet: true } },
      'Password set by superadmin',
      req,
    );
    res.json({ success: true, data: sanitizeUserRecord(user) });
  } catch (err) {
    console.error('Admin password change failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update password' });
  }
});

// ==================== PERMISSIONS & ADMINS ====================
router.get('/permissions', requireAdmin, (req, res) => {
  res.json({
    success: true,
    data: {
      role: req.user.role,
      matrix: PERMISSION_MATRIX,
      rights: req.rights,
      capabilities: PERMISSION_MATRIX.filter(p => req.rights.includes(p.key)).map(p => p.feature),
    },
  });
});

router.get('/admins', requireSuperAdmin, async (req, res) => {
  try {
    const admins = await prisma.user.findMany({
      where: { role: { in: ['admin', 'superadmin'] } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, name: true, email: true, role: true, status: true,
        subPlanSlug: true, subStatus: true, subExpiresAt: true, createdAt: true, lastLoginAt: true,
      },
    });
    const records = await prisma.siteSettings.findMany({
      where: { key: { in: admins.map(a => rightsKey(a.id)) } }, select: { key: true, value: true },
    });
    const policies = new Map(records.map(r => [r.key, r]));
    res.json({ success: true, data: admins.map(a => ({
      ...a, rights: effectiveRights(a.role, policies.get(rightsKey(a.id))),
    })) });
  } catch (err) {
    console.error('Admin list query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load admins' });
  }
});

router.patch('/admins/:id/rights', requireSuperAdmin, async (req, res) => {
  const id = parseUserId(req.params.id);
  const rights = req.body?.rights;
  if (!id || !validRights(rights)) return res.status(400).json({ success: false, message: 'Invalid rights or missing user access' });
  try {
    const saved = await prisma.$transaction(async tx => {
      const target = await tx.user.findUnique({ where: { id }, select: { email: true, role: true } });
      if (target?.role !== 'admin' || id === req.user.userId) return false;
      const before = await tx.siteSettings.findUnique({ where: { key: rightsKey(id) } });
      await saveRights(tx, id, rights, req.user.userId);
      await tx.adminAuditLog.create({ data: {
        adminId: req.user.userId, adminEmail: req.user.email, action: 'admin_rights_update',
        targetType: 'user', targetId: id, targetIdentifier: target.email,
        changesBefore: { rights: effectiveRights(target.role, before) }, changesAfter: { rights },
        reason: 'Admin permissions changed', ipAddress: req.ip || '', userAgent: req.headers['user-agent'] || '',
      } });
      return true;
    });
    if (!saved) return res.status(403).json({ success: false, message: 'Only regular admin permissions can be changed' });
    res.json({ success: true, data: { rights } });
  } catch {
    res.status(500).json({ success: false, message: 'Could not save permissions' });
  }
});

// ==================== CREATE ADMIN ====================
router.post('/admins', requireSuperAdmin, async (req, res) => {
  try {
    const bcrypt = require('bcryptjs');
    const { name, email: rawEmail, password } = req.body || {};
    const email = normalizeGmailEmail(rawEmail);
    if (typeof name !== 'string' || !name.trim() || !rawEmail || typeof password !== 'string' || !password)
      return res.status(400).json({ success: false, message: 'name, email and password required' });
    if (!email)
      return res.status(400).json({ success: false, message: GMAIL_REQUIRED_MESSAGE, code: 'GMAIL_REQUIRED' });
    if (password.length < 6 || password.length > 128)
      return res.status(400).json({ success: false, message: 'Password must be 6 to 128 characters' });

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ success: false, message: 'Email already registered' });

    const now = new Date();
    const hashed = await bcrypt.hash(password, 12);

    const admin = await prisma.$transaction(async tx => {
      const account = await tx.user.create({
        data: {
          name: name.trim().slice(0, 120), email, password: hashed,
          authProvider: 'local', isVerified: true, role: 'admin', status: 'active',
          subPlanSlug: 'free', subStatus: 'active', subStartedAt: now, subAutoRenew: false,
        },
      });
      await saveRights(tx, account.id, [], req.user.userId);
      return account;
    });

    await auditLog(req.user, 'admin_create', 'user', admin.id, admin.email, { after: { role: 'admin' } }, 'Admin account created', req);
    res.json({ success: true, data: sanitizeUserRecord(admin) });
  } catch (err) {
    console.error('Create admin failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to create admin account' });
  }
});

router.patch('/users/:id/role', requireSuperAdmin, async (req, res) => {
  try {
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });
    const { role } = req.body || {};
    if (!['user', 'admin'].includes(role))
      return res.status(400).json({ success: false, message: 'role must be user or admin' });

    const before = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, email: true } });
    if (!before) return res.status(404).json({ success: false, message: 'User not found' });
    if (before.role === 'superadmin') return res.status(403).json({ success: false, message: 'Cannot modify a superadmin' });

    if (role === before.role) return res.status(409).json({ success: false, message: 'Role is already assigned' });
    const user = await prisma.$transaction(async tx => {
      const changed = await tx.user.update({
        where: { id: userId, role: before.role }, data: { role, activeToken: null },
      });
      // Promotion always starts with dashboard counts only, even after a previous demotion.
      await saveRights(tx, userId, [], req.user.userId);
      return changed;
    });
    clearAuthCache();
    require('./auth').clearMeCache();
    socketService.notifySessionReplaced(userId, null);
    await auditLog(req.user, role === 'admin' ? 'admin_create' : 'admin_demote', 'user', user.id, user.email, { before: { role: before.role }, after: { role } }, 'Role changed by superadmin', req);
    res.json({ success: true, data: sanitizeUserRecord(user) });
  } catch (err) {
    console.error('Admin role update failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update user role' });
  }
});

// ─── GRANT TRIAL TO ONE USER ───
router.post('/users/:id/grant-trial', requireRight('grants'), async (req, res) => {
  try {
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });
    const force = req.body?.force === true;

    const result = await grantTrialIfEligible(prisma, userId, { force });
    if (!result.user) return res.status(404).json({ success: false, message: 'User not found' });

    if (!result.granted) {
      const messages = {
        not_user: 'Cannot grant trial to admin accounts',
        inactive: 'User account is not active',
        already_pro: 'User already has Pro',
        trial_active: 'User already has an active trial',
        trial_used: 'User already used their trial. Use force to re-grant.',
        invalid_plan: 'User plan is not eligible for trial',
        trial_disabled: 'Free trial is disabled in Settings. Enable it to grant trials.',
      };
      return res.status(400).json({ success: false, message: messages[result.reason] || 'Trial not granted', reason: result.reason });
    }

    clearAuthCache();
    require('./auth').clearMeCache();

    await auditLog(req.user, 'plan_change', 'user', result.user.id, result.user.email,
      { before: { planSlug: 'free' }, after: { planSlug: 'trial' } },
      force ? 'Trial re-granted by admin' : 'Trial granted by admin', req);

    const cfg = await getTrialConfig(prisma);
    res.json({
      success: true,
      message: `${cfg.label} trial granted`,
      data: { id: result.user.id, subPlanSlug: result.user.subPlanSlug, subExpiresAt: result.user.subExpiresAt },
    });
  } catch (err) {
    console.error('Admin grant trial failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to grant trial' });
  }
});

// ─── GRANT TRIAL TO ALL ELIGIBLE EXISTING USERS ───
router.post('/grant-trial-all', requireSuperAdmin, async (req, res) => {
  try {
    const cfg = await getTrialConfig(prisma);
    if (!cfg.enabled) {
      return res.status(400).json({
        success: false,
        message: 'Free trial is disabled in Settings',
        reason: 'trial_disabled',
        data: { eligible: 0, granted: 0 },
      });
    }

    const { eligible, granted } = await grantTrialToAllEligible(prisma);
    clearAuthCache();
    require('./auth').clearMeCache();
    await auditLog(req.user, 'plan_change', 'system', 0, null,
      { before: {}, after: { granted, eligible } },
      `Bulk trial grant: ${granted}/${eligible} users`, req);
    res.json({
      success: true,
      message: `Trial granted to ${granted} of ${eligible} eligible users`,
      data: { eligible, granted },
    });
  } catch (err) {
    console.error('Bulk trial grant failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to grant trials' });
  }
});

// ─── CHANGE USER PLAN (subscription only — never changes role) ───
router.patch('/users/:id/plan', requireRight('grants'), async (req, res) => {
  try {
    const userId = parseUserId(req.params.id);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid user id' });
    const { planSlug, reason, durationMonths, durationMinutes } = req.body || {};

    const before = await prisma.user.findUnique({ where: { id: userId }, select: { subPlanSlug: true, subExpiresAt: true, role: true } });
    if (!before) return res.status(404).json({ success: false, message: 'User not found' });
    if (before.role !== 'user') return res.status(403).json({ success: false, message: 'Cannot modify an admin or superadmin' });

    const now = new Date();
    const resolved = resolveAdminPlanUpdate({ planSlug, durationMonths, durationMinutes, before, now });
    if (!resolved.ok) return res.status(resolved.status).json({ success: false, message: resolved.message });

    const plan = await prisma.subscriptionPlan.findFirst({ where: { slug: resolved.lookupPlanSlug } });
    if (!plan) return res.status(400).json({ success: false, message: 'Plan is not available yet. Run the plan seed first.' });

    const subData = {
      planId: plan.id, planSlug: resolved.planSlug, amount: 0,
      startedAt: now, expiresAt: resolved.expiresAt || new Date('2099-12-31'),
      billingCycle: resolved.billingCycle, paymentStatus: 'completed',
      paymentMethod: resolved.paymentMethod, paidAt: now, status: 'active', cancelReason: ''
    };

    const user = await prisma.$transaction(async tx => {
      await tx.userSubscription.updateMany({ where: { userId, status: 'active' }, data: { status: 'expired', cancelledAt: now, cancelReason: 'Plan changed by admin' } });
      if (resolved.createSubscription) await tx.userSubscription.create({ data: { userId, ...subData } });
      return tx.user.update({
        where: { id: userId },
        data: { subPlanId: plan.id, subPlanSlug: resolved.planSlug, subStatus: 'active', subStartedAt: now, subExpiresAt: resolved.expiresAt, subAutoRenew: false,
          queuedPlanId: null, queuedPlanSlug: null, queuedBillingCycle: null, queuedAmount: null, queuedStatus: null, queuedPurchasedAt: null }
      });
    });
    clearAuthCache();
    require('./auth').clearMeCache();

    await auditLog(req.user, 'plan_change', 'user', user.id, user.email, { before: { planSlug: before.subPlanSlug }, after: { planSlug } }, reason || `Plan changed to ${planSlug} by admin`, req);

    const { getIo } = require('../socketInstance');
    const io = getIo();
    if (io) io.to(`user:${userId}`).emit('planUpdate', { planSlug, status: 'active', expiresAt: user.subExpiresAt });

    res.json({ success: true, data: sanitizeUserRecord(user) });
  } catch (err) {
    console.error('Admin plan update failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update user plan' });
  }
});

// ==================== PLANS ====================
router.get('/plans', requireSuperAdmin, async (req, res) => {
  try {
    const plans = await prisma.subscriptionPlan.findMany({ where: { slug: { in: [...PAID_PLAN_SLUGS] } }, orderBy: { displayOrder: 'asc' } });
    res.json({ success: true, data: plans });
  } catch (err) {
    console.error('Admin plans query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load plans' });
  }
});

router.post('/plans', requireSuperAdmin, async (req, res) => {
  try {
    const { slug, name, description, price, yearlyPrice, currency, features, isActive, displayOrder,
            maxMarketsTracked, apiCallsPerMin, advancedAnalytics, bookieBookAccess,
            predictionEngine, oddsAlerts, telegramNotifications } = req.body || {};
    if (typeof slug !== 'string' || !slug.trim() || typeof name !== 'string' || !name.trim() || price === undefined || yearlyPrice === undefined)
      return res.status(400).json({ success: false, message: 'slug, name, price, yearlyPrice required' });
    const parsedPrice = finiteNonNegativeNumber(price);
    const parsedYearly = finiteNonNegativeNumber(yearlyPrice);
    if (parsedPrice == null || parsedYearly == null)
      return res.status(400).json({ success: false, message: 'price and yearlyPrice must be non-negative numbers' });
    const data = {
      slug: slug.trim(), name: name.trim(), description, price: Math.round(parsedPrice), yearlyPrice: Math.round(parsedYearly),
      currency, features, isActive, displayOrder, maxMarketsTracked, apiCallsPerMin, advancedAnalytics,
      bookieBookAccess, predictionEngine, oddsAlerts, telegramNotifications, createdBy: req.user.userId
    };
    const plan = await prisma.subscriptionPlan.upsert({
      where: { slug: data.slug },
      update: data,
      create: data
    });
    await publicCache.invalidate('active-plans');
    await auditLog(req.user, 'plan_create', 'plan', plan.id, plan.slug, { after: plan }, '', req);
    res.json({ success: true, data: plan });
  } catch (err) {
    console.error('Create/upsert plan failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to save plan' });
  }
});

router.patch('/plans/:id', requireSuperAdmin, async (req, res) => {
  try {
    const planId = parseUserId(req.params.id);
    if (!planId) return res.status(400).json({ success: false, message: 'Invalid plan id' });
    const { name, description, price, yearlyPrice, currency, features, isActive, displayOrder,
            maxMarketsTracked, apiCallsPerMin, advancedAnalytics, bookieBookAccess,
            predictionEngine, oddsAlerts, telegramNotifications } = req.body || {};
    if (price !== undefined && finiteNonNegativeNumber(price) == null)
      return res.status(400).json({ success: false, message: 'price must be a non-negative number' });
    if (yearlyPrice !== undefined && finiteNonNegativeNumber(yearlyPrice) == null)
      return res.status(400).json({ success: false, message: 'yearlyPrice must be a non-negative number' });
    const data = Object.fromEntries(Object.entries({
      name: typeof name === 'string' ? name.trim() : undefined,
      description,
      price: price !== undefined ? Math.round(Number(price)) : undefined,
      yearlyPrice: yearlyPrice !== undefined ? Math.round(Number(yearlyPrice)) : undefined,
      currency, features, isActive, displayOrder, maxMarketsTracked, apiCallsPerMin, advancedAnalytics,
      bookieBookAccess, predictionEngine, oddsAlerts, telegramNotifications
    }).filter(([, v]) => v !== undefined));
    const before = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!before) return res.status(404).json({ success: false, message: 'Plan not found' });
    const plan = await prisma.subscriptionPlan.update({ where: { id: planId }, data });
    await auditLog(req.user, 'plan_update', 'plan', plan.id, plan.slug, { before, after: plan }, '', req);
    await publicCache.invalidate('active-plans');
    res.json({ success: true, data: plan });
  } catch (err) {
    console.error('Update plan failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update plan' });
  }
});

// ==================== COUPONS ====================
router.get('/coupons', requireRight('coupons'), async (req, res) => {
  try {
    const coupons = await prisma.promoCode.findMany({ orderBy: { createdAt: 'desc' } });
    res.json({ success: true, data: coupons });
  } catch (err) {
    console.error('Admin coupons query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load coupons' });
  }
});

router.post('/coupons', requireSuperAdmin, async (req, res) => {
  try {
    const { code, description, discountType, discountValue, maxDiscount, applicablePlans,
            usageLimit, perUserLimit, validFrom, validUntil, isActive } = req.body || {};
    const val = finiteNonNegativeNumber(discountValue);
    const fromDate = validOptionalDate(validFrom);
    const untilDate = validOptionalDate(validUntil);
    if (typeof code !== 'string' || !code.trim() || !discountType || val == null || !fromDate || !untilDate)
      return res.status(400).json({ success: false, message: 'Valid code, discountType, discountValue, validFrom, and validUntil required' });
    const coupon = await prisma.promoCode.create({
      data: { code: code.trim(), description, discountType, discountValue: val, maxDiscount, applicablePlans,
              usageLimit, perUserLimit, validFrom: fromDate, validUntil: untilDate, isActive, createdBy: req.user.userId }
    });
    await auditLog(req.user, 'coupon_create', 'coupon', coupon.id, coupon.code, { after: coupon }, '', req);
    res.json({ success: true, data: coupon });
  } catch (err) {
    console.error('Create coupon failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to create coupon' });
  }
});

router.patch('/coupons/:id', requireSuperAdmin, async (req, res) => {
  try {
    const couponId = parseUserId(req.params.id);
    if (!couponId) return res.status(400).json({ success: false, message: 'Invalid coupon id' });
    const { description, discountType, discountValue, maxDiscount, applicablePlans,
            usageLimit, perUserLimit, validFrom, validUntil, isActive } = req.body || {};
    if (discountValue !== undefined && finiteNonNegativeNumber(discountValue) == null)
      return res.status(400).json({ success: false, message: 'discountValue must be a non-negative number' });
    const parsedFrom = validFrom !== undefined ? validOptionalDate(validFrom) : undefined;
    const parsedUntil = validUntil !== undefined ? validOptionalDate(validUntil) : undefined;
    if ((validFrom !== undefined && !parsedFrom) || (validUntil !== undefined && !parsedUntil))
      return res.status(400).json({ success: false, message: 'Invalid validFrom or validUntil date' });
    const data = Object.fromEntries(Object.entries({ description, discountType, discountValue,
      maxDiscount, applicablePlans, usageLimit, perUserLimit, validFrom: parsedFrom, validUntil: parsedUntil, isActive
    }).filter(([, v]) => v !== undefined));
    const coupon = await prisma.promoCode.update({ where: { id: couponId }, data });
    res.json({ success: true, data: coupon });
  } catch (err) {
    console.error('Update coupon failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update coupon' });
  }
});

// ==================== SETTINGS ====================
router.get('/trial-settings', requireRight('grants'), async (_req, res) => {
  try {
    const data = await prisma.siteSettings.findMany({
      where: { key: { in: [...trialKeys] } }, select: { key: true, value: true },
    });
    res.json({ success: true, data });
  } catch {
    res.status(500).json({ success: false, message: 'Unable to load trial settings' });
  }
});

router.get('/settings', requireSuperAdmin, async (req, res) => {
  try {
    const settings = await prisma.siteSettings.findMany({ where: { category: { notIn: ['admin_access', tossPrediction.CATEGORY, cricketPrediction.CATEGORY] } }, orderBy: [{ category: 'asc' }, { key: 'asc' }] });
    res.json({ success: true, data: settings });
  } catch (err) {
    console.error('Admin settings query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load settings' });
  }
});

router.patch('/settings/:key', requireSuperAdmin, async (req, res) => {
  try {
    let settingKey = req.params.key;
    if (settingKey.trim().toLowerCase().startsWith(cricketPrediction.PREFIX))
      return res.status(403).json({ success: false, message: 'Live cricket predictions are read-only' });
    if (settingKey.trim().toLowerCase().startsWith(tossPrediction.PREFIX))
      return res.status(403).json({ success: false, message: 'Edit predictions from the toss page' });
    if (settingKey.trim().toLowerCase().startsWith(PREFIX.toLowerCase()))
      return res.status(403).json({ success: false, message: 'Use admin permissions to change access' });
    let settingValue = req.body?.value;

    if (settingKey === LEGACY_SIGNUP_KEY) {
      if (typeof settingValue !== 'boolean') {
        return res.status(400).json({ success: false, message: 'allowSignups must be boolean' });
      }
      settingKey = SIGNUP_MODE_KEY;
      settingValue = settingValue ? 'both' : 'admin_only';
    }

    if (settingKey === SIGNUP_MODE_KEY) {
      const v = validateSignupModeValue(settingValue);
      if (!v.ok) return res.status(400).json({ success: false, message: v.message });
      settingValue = v.value;
    }

    if (settingKey === SITE_MODE_KEY) {
      const v = validateSiteModeValue(settingValue);
      if (!v.ok) return res.status(400).json({ success: false, message: v.message });
      settingValue = v.value;
    }

    if (trialKeys.has(req.params.key)) {
      const checked = validateTrialSetting(req.params.key, req.body?.value);
      if (!checked.ok) return res.status(400).json({ success: false, message: checked.message });
      req.body.value = checked.value;
      settingValue = checked.value;

      if (req.params.key === 'trialDurationValue' || req.params.key === 'trialDurationUnit') {
        const rows = await prisma.siteSettings.findMany({
          where: { key: { in: ['trialDurationValue', 'trialDurationUnit'] } },
        });
        const map = Object.fromEntries(rows.map(r => [r.key, r.value]));
        const nextValue = req.params.key === 'trialDurationValue' ? checked.value : (map.trialDurationValue ?? 30);
        const nextUnit = req.params.key === 'trialDurationUnit' ? checked.value : (map.trialDurationUnit ?? 'minutes');
        const dur = validateTrialDuration(nextValue, nextUnit);
        if (!dur.ok) return res.status(400).json({ success: false, message: dur.message });
      }
    }

    const before = await prisma.siteSettings.findUnique({ where: { key: settingKey } });
    const setting = await prisma.siteSettings.upsert({
      where: { key: settingKey },
      update: { value: settingValue, updatedBy: req.user.userId },
      create: { key: settingKey, value: settingValue, updatedBy: req.user.userId }
    });
    invalidateSiteSettingsCache();
    await auditLog(req.user, 'settings_update', 'settings', setting.id, setting.key, { before, after: setting }, req.body?.reason, req);
    res.json({ success: true, data: setting });
  } catch (err) {
    console.error('Update setting failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to update setting' });
  }
});

// ==================== SUBSCRIPTION LOGS ====================
router.get('/subscription-logs', requireRight('history'), async (req, res) => {
  try {
    const { page = 1, limit = 50, search = '', paymentStatus = '', planSlug = '', status = '' } = req.query;
    const {page:safePage,limit:safeLimit,skip} = pagination({page,limit},50);
    const where = {};
    if (paymentStatus === 'paid') {
      Object.assign(where, { paymentStatus: 'completed', currency: 'INR', amount: { gt: 0 },
        planSlug: { in: [...PAID_PLAN_SLUGS] } });
    } else if (paymentStatus === 'zero') {
      Object.assign(where, { paymentStatus: 'completed', amount: 0 });
    } else if (paymentStatus) where.paymentStatus = paymentStatus;
    if (req.query.month || paymentStatus === 'paid') {
      const dates = paymentDates(req.query.month);
      if (!dates) return res.status(400).json({ success: false, message: 'Choose a valid month' });
      where.OR = dates;
    }
    if (planSlug) where.AND = [{ planSlug }];
    if (status) where.status = status;
    const searchWhere = userSearchWhere(search);
    if (searchWhere) {
      where.user = searchWhere;
    }

    const [logs, total] = await Promise.all([
      prisma.userSubscription.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: safeLimit,
        select: {
          id: true, planSlug: true, amount: true, currency: true, discountAmount: true, couponCode: true,
          startedAt: true, expiresAt: true, billingCycle: true, paymentStatus: true, paymentMethod: true,
          gatewayOrderId: true, gatewayPaymentId: true, paidAt: true, status: true,
          cancelledAt: true, cancelReason: true, createdAt: true,
          user: { select: { id: true, name: true, email: true, subPlanSlug: true, subStatus: true, subExpiresAt: true } },
        },
      }),
      prisma.userSubscription.count({ where }),
    ]);
    res.json({ success: true, data: logs, pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } });
  } catch (err) {
    console.error('Subscription logs query failed:', err.code || err.name);
    res.status(500).json({ success: false, message: 'Unable to load subscription logs. Please try again.' });
  }
});

// ==================== AUDIT LOGS ====================
router.get('/audit-logs', requireRight('audit'), async (req, res) => {
  try {
    const { page = 1, limit = 50, action = '', adminId = '' } = req.query;
    const {page:safePage,limit:safeLimit,skip} = pagination({page,limit},50);
    const where = {};
    if (action) where.action = action;
    if (adminId) {
      const parsedAdminId = parseUserId(adminId);
      if (!parsedAdminId) return res.status(400).json({ success: false, message: 'Invalid adminId filter' });
      where.adminId = parsedAdminId;
    }

    const [logs, total] = await Promise.all([
      prisma.adminAuditLog.findMany({
        where, orderBy: { createdAt: 'desc' },
        skip, take: safeLimit,
        ...(req.user.role === 'superadmin'
          ? { include: { admin: { select: { name: true, email: true } } } }
          : { select: { id: true, action: true, createdAt: true, adminEmail: true, targetType: true, targetId: true } }),
      }),
      prisma.adminAuditLog.count({ where })
    ]);
    res.json({ success: true, data: logs, pagination: { page: safePage, limit: safeLimit, total } });
  } catch (err) {
    console.error('Audit logs query failed:', err.message);
    res.status(500).json({ success: false, message: 'Unable to load audit logs' });
  }
});

// ──── Scraper Session Management (Database SSOT + Auto-Login) ────
router.get('/scraper/status', requireSuperAdmin, async (req, res) => {
  try {
    const tllSession = require('../services/scraper-tennisliveload/session');
    await Promise.all([tllSession.syncFromDbIfStale(15000), tllSession.syncLoginRecoveryStatus()]);
    const status = tllSession.getStatus();
    res.json({ success: true, data: status });
  } catch (err) {
    console.error('Scraper status query failed:', err.message);
    res.status(500).json({ success: false, error: 'Unable to check scraper status' });
  }
});

router.post('/scraper/emergency-login', requireSuperAdmin, async (req, res) => {
  try {
    const tllSession = require('../services/scraper-tennisliveload/session');
    console.log('⚡ [Admin] Manual auto-login triggered from admin panel...');
    const ok = await tllSession.autoLogin({ reason: 'admin_manual_trigger' });
    const status = tllSession.getStatus();
    if (ok) {
      res.json({ success: true, message: 'Fresh session created and saved to MariaDB Database!', data: status });
    } else {
      res.status(status.loginRetryAt ? 429 : 502).json({
        success: false,
        error: status.lastLoginError || 'Upstream login recovery is waiting before retrying.',
        data: status,
      });
    }
  } catch (err) {
    console.error('Scraper emergency login failed:', err.message);
    res.status(500).json({ success: false, error: 'Scraper login error' });
  }
});

router.post('/scraper/cookie', requireSuperAdmin, async (req, res) => {
  const { cookie } = req.body || {};
  if (!cookie || typeof cookie !== 'string' || !cookie.trim()) {
    return res.status(400).json({ error: 'Valid cookie string is required' });
  }
  const tllSession = require('../services/scraper-tennisliveload/session');
  const saved = await tllSession.saveSession(cookie.trim());
  if (!saved) return res.status(422).json({ success: false, error: 'Unable to save the session cookie to MariaDB.' });
  const status = tllSession.getStatus();
  res.json({ success: true, message: 'Session cookie updated and persisted to MariaDB Database', data: status });
});

module.exports = router;
