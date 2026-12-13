const crypto = require('crypto');

// Polling adds fresh transport timestamps even when the useful match data did not
// change. Exclude only those top-level fields; nested trade timestamps remain part
// of the fingerprint so a new trade always reaches connected clients.
const VOLATILE_ROOT_FIELDS = new Set([
  'updatedAt',
  'serverTime',
  'fetchedAt',
  'scrapedAt',
  'timestamp',
]);

function stripVolatileRootFields(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !VOLATILE_ROOT_FIELDS.has(key)),
  );
}

const BUNDLE_SECTIONS = ['cricket', 'toss', 'session', 'crex'];

function hashValue(value) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(value))
    .digest('hex');
}

function fingerprintMatchBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') return '';

  const stableBundle = {
    matchId: String(bundle.matchId || ''),
    sport: bundle.sport || 'cricket',
    cricket: stripVolatileRootFields(bundle.cricket),
    toss: stripVolatileRootFields(bundle.toss),
    session: stripVolatileRootFields(bundle.session),
    crex: stripVolatileRootFields(bundle.crex),
  };

  return hashValue(stableBundle);
}

function fingerprintBundleSection(sectionValue) {
  return hashValue(stripVolatileRootFields(sectionValue) ?? null);
}

function fingerprintBundleSections(bundle) {
  const sections = {};
  if (!bundle || typeof bundle !== 'object') return sections;
  for (const key of BUNDLE_SECTIONS) {
    if (Object.prototype.hasOwnProperty.call(bundle, key)) {
      sections[key] = fingerprintBundleSection(bundle[key]);
    }
  }
  return sections;
}

/**
 * Emits only sections whose content changed since the client's previous bundle
 * baseline so a single CREX/session update does not resend full trade arrays.
 */
function diffMatchBundle(previousSections, bundle) {
  const nextSections = fingerprintBundleSections(bundle);
  if (!previousSections) {
    return { payload: bundle, sections: nextSections };
  }

  const changed = {};
  let changedCount = 0;
  for (const key of BUNDLE_SECTIONS) {
    if (Object.prototype.hasOwnProperty.call(nextSections, key) && nextSections[key] !== previousSections[key]) {
      changed[key] = bundle[key];
      changedCount++;
    }
  }
  if (!changedCount) {
    return { payload: null, sections: previousSections };
  }

  return {
    payload: {
      matchId: String(bundle.matchId || ''),
      ...(bundle.sport ? { sport: bundle.sport } : {}),
      ...changed,
      ...(bundle.updatedAt !== undefined ? { updatedAt: bundle.updatedAt } : {}),
    },
    sections: { ...previousSections, ...nextSections },
  };
}

module.exports = {
  BUNDLE_SECTIONS,
  fingerprintMatchBundle,
  fingerprintBundleSection,
  fingerprintBundleSections,
  diffMatchBundle,
  stripVolatileRootFields,
};
