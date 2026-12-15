const { verifyToken } = require('./auth');
const prisma = require('../db/prisma');
const { rightsKey, effectiveRights } = require('../lib/adminPermissions');

function requireRole(...roles) {
  return (req, res, next) => verifyToken(req, res, async () => {
    res.set('Cache-Control', 'private, no-store');
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }
    try {
      // Never authorize a sensitive operation from the stale bearer-token cache.
      const account = await prisma.user.findUnique({
        where: { id: req.user.userId }, select: { role: true, status: true, activeToken: true },
      });
      if (account?.status !== 'active' || account.role !== req.user.role ||
          !account.activeToken || account.activeToken !== req.headers.authorization.slice(7)) {
        return res.status(403).json({ success: false, message: 'Admin access has changed' });
      }
      const record = account.role === 'admin' ? await prisma.siteSettings.findUnique({
        where: { key: rightsKey(req.user.userId) }, select: { value: true },
      }) : null;
      req.rights = effectiveRights(account.role, record);
    } catch {
      return res.status(503).json({ success: false, message: 'Unable to verify permissions' });
    }
    next();
  });
}

const requireAdmin = requireRole('admin', 'superadmin');
const requireSuperAdmin = requireRole('superadmin');
const requireRight = key => (req, res, next) => requireAdmin(req, res, () => {
  if (!req.rights.includes(key)) return res.status(403).json({ success: false, message: 'Permission required' });
  next();
});

module.exports = { requireAdmin, requireSuperAdmin, requireRole, requireRight };
