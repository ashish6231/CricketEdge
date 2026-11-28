const { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } = require('../shared/accountEmail.mjs');
const passport = require('passport');
const prisma = require('../db/prisma');
const { getApiPublicUrl } = require('../lib/publicUrl');
const { grantTrialToNewUser, syncUserTrialState } = require('../lib/subscriptionAccess');
const { areSignupsAllowed } = require('../lib/siteSettings');

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const user = await prisma.user.findUnique({ where: { id } });
    done(null, user);
  } catch (err) { done(err, null); }
});

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;

if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
  const GoogleStrategy = require('passport-google-oauth20').Strategy;
  passport.use(new GoogleStrategy({
    clientID: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    callbackURL: `${getApiPublicUrl()}/api/auth/google/callback`,
  }, async (accessToken, refreshToken, profile, done) => {
    try {
      const emailObj = profile.emails?.[0];
      if (emailObj?.verified === false) {
        return done(null, false, { message: 'Verified Google email required' });
      }
      const email = typeof emailObj?.value === 'string' ? emailObj.value.trim().toLowerCase() : '';
      let user = await prisma.user.findUnique({ where: { googleId: profile.id } });
      if (!user) {
        user = await prisma.user.findUnique({ where: { email } });
        if (user) {
          user = await prisma.user.update({
            where: { id: user.id },
            data: { googleId: profile.id, authProvider: 'google', avatar: user.avatar || profile.photos[0]?.value || '' }
          });
        } else {
          if (!(await areSignupsAllowed(prisma))) {
            return done(null, false, { message: 'New signups are currently disabled' });
          }
          if (!normalizeGmailEmail(email)) {
            return done(null, false, { message: GMAIL_REQUIRED_MESSAGE, code: 'GMAIL_REQUIRED' });
          }
          const now = new Date();
          user = await prisma.user.create({
            data: {
              googleId: profile.id, email,
              name: profile.displayName, avatar: profile.photos[0]?.value || '',
              authProvider: 'google', isVerified: true,
              role: 'user', subPlanSlug: 'free', subStatus: 'active', subStartedAt: now, subAutoRenew: false
            }
          });
          const result = await grantTrialToNewUser(prisma, user.id, now);
          user = result.user || await prisma.user.findUnique({ where: { id: user.id } });
        }
      }
      if (user.status === 'banned') return done(null, false, { message: 'Account banned' });
      if (user.status === 'suspended') return done(null, false, { message: 'Account suspended' });
      user = (await syncUserTrialState(prisma, user.id)).user;
      done(null, user);
    } catch (err) { done(err, null); }
  }));
} else {
  console.log('⚠️  Google OAuth not configured.');
}

module.exports = passport;
