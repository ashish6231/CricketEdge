// Only these actions can be delegated. All other privileged routes stay superadmin-only.
const PERMISSION_MATRIX = [
  ['users', 'View users and subscribers', true],
  ['moderate', 'Ban, suspend or restore users', true],
  ['grants', 'Grant trials and change individual plans', true],
  ['history', 'View subscription logs, amounts and payment IDs', true],
  ['reports', 'View revenue and export monthly reports', false],
  ['coupons', 'View coupons', true],
  ['audit', 'Read admin audit logs', true],
].map(([key, feature, admin]) => ({ key, feature, admin, superadmin: true }));
const PREFIX = 'adminRights.';
const rightsKey = id => PREFIX + id;
const keys = PERMISSION_MATRIX.map(p => p.key);
const defaults = PERMISSION_MATRIX.filter(p => p.admin).map(p => p.key);
const dependsOnUsers = ['moderate', 'grants', 'history'];

function validRights(value) {
  return Array.isArray(value) && value.length === new Set(value).size &&
    value.every(key => keys.includes(key)) &&
    (value.includes('users') || !value.some(key => dependsOnUsers.includes(key)));
}

function effectiveRights(role, record) {
  if (role === 'superadmin') return [...keys];
  if (role !== 'admin') return [];
  if (!record) return [...defaults]; // Existing admins keep their individual-user workflows.
  return validRights(record.value) ? record.value : [];
}

async function saveRights(tx, id, value, actor) {
  if (!validRights(value)) throw new Error('Invalid admin rights');
  const key = rightsKey(id);
  const data = { value, updatedBy: actor, category: 'admin_access', isPublic: false };
  return tx.siteSettings.upsert({ where: { key }, create: { key, ...data }, update: data });
}

module.exports = { PERMISSION_MATRIX, PREFIX, rightsKey, effectiveRights, validRights, saveRights };
