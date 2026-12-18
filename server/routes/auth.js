const { normalizeGmailEmail, GMAIL_REQUIRED_MESSAGE } = require('../shared/accountEmail.mjs');
const express = require('express');
const { getFrontendUrl } = require('../lib/publicUrl');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const router = express.Router();
const { generateToken, clearAuthCache, invalidateAuthCache, invalidateUserAuthCache, optionalAuth } = require('../middleware/auth');
const invalidateUserCache = typeof invalidateUserAuthCache === 'function' ? invalidateUserAuthCache : clearAuthCache;
const prisma = require('../db/prisma');
const { isPoolUnavailable } = require('../db/connectionQuota');
const socketService = require('../services/socketService');
const {
  grantTrialToNewUser,
  getTrialConfig,
  getTrialMinutesLeft,
  isActiveTrial,
  syncUserTrialState,
  refreshUserSubscriptionState,
} = require('../lib/subscriptionAccess');
const { areSignupsAllowed, getSignupMode, isPublicSignupAllowed, getSiteName, getSiteMode, isFreeMode } = require('../lib/siteSettings');

let emailEnabled = false;
let transporter = null;
try {
  const nodemailer = require('nodemailer');
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || '',
    port: process.env.SMTP_PORT || 587,
    secure: false,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: { user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '' }
  });
  transporter.verify((err) => { if (!err) emailEnabled = true; });
} catch { /* nodemailer not installed */ }

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function otpMatches(expected, candidate) {
  if (typeof expected !== 'string' || typeof candidate !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendOTP(email, otp, name) {
  const subject = 'CricEdge - Password Reset OTP';
  const safeName = escapeHtml(name || 'User');
  const html = `
    <div style="font-family:Inter,sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0f172a;color:#fff;border-radius:16px;">
      <h2 style="margin:0 0 8px;font-size:24px;">🔐 Password Reset</h2>
      <p style="color:#94a3b8;margin:0 0 24px;">Hi ${safeName}, use this OTP to reset your CricEdge password.</p>
      <div style="background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.3);border-radius:12px;padding:20px;text-align:center;margin-bottom:24px;">
        <div style="font-size:36px;font-weight:800;letter-spacing:8px;color:#6366f1;">${otp}</div>
        <div style="font-size:12px;color:#64748b;margin-top:8px;">Valid for 10 minutes</div>
      </div>
      <p style="color:#64748b;font-size:13px;">If you didn't request this, ignore this email.</p>
    </div>
  `;
  if (emailEnabled && transporter) {
    await transporter.sendMail({ from: process.env.SMTP_USER || 'noreply@cricedge.in', to: email, subject, html });
  } else if (process.env.NODE_ENV !== 'production') {
    console.log(`\n📧 [DEV] OTP EMAIL TO ${email}:\nSubject: ${subject}\nOTP: ${otp}\n`);
  } else {
    console.warn(`⚠️ SMTP not configured — OTP email for ${email} was not sent`);
  }
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.avatar || '',
    role: user.role || 'user',
    createdAt: user.createdAt,
    authProvider: user.authProvider,
    telegramId: user.telegramId || null,
    telegramUsername: user.telegramUsername || null,
    subscription: {
      planSlug: user.subPlanSlug || 'free',
      status: user.subStatus || 'active',
      expiresAt: user.subExpiresAt,
      isTrial: isActiveTrial(user),
      trialMinutesLeft: getTrialMinutesLeft(user),
    }
  };
}

/** In-memory OTP fail counters — clears on success / expiry window */
const otpFailCounts = new Map();
const OTP_MAX_FAILS = 5;
const OTP_LOCK_MS = 15 * 60 * 1000;

function otpFailKey(email) {
  return String(email || '').trim().toLowerCase();
}

function isOtpLocked(email) {
  const entry = otpFailCounts.get(otpFailKey(email));
  if (!entry) return false;
  if (Date.now() > entry.lockedUntil && entry.count >= OTP_MAX_FAILS) {
    otpFailCounts.delete(otpFailKey(email));
    return false;
  }
  return entry.count >= OTP_MAX_FAILS;
}

function recordOtpFail(email) {
  const key = otpFailKey(email);
  const entry = otpFailCounts.get(key) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= OTP_MAX_FAILS) {
    entry.lockedUntil = Date.now() + OTP_LOCK_MS;
  }
  otpFailCounts.set(key, entry);
  if (otpFailCounts.size > 1000) {
    const now = Date.now();
    for (const [k, v] of otpFailCounts) {
      if (v.lockedUntil && now > v.lockedUntil) otpFailCounts.delete(k);
    }
  }
}

function clearOtpFails(email) {
  otpFailCounts.delete(otpFailKey(email));
}

// ─── PUBLIC SIGNUP STATUS ───
router.get('/signup-status', async (_req, res) => {
  try {
    const [mode, siteName, siteMode] = await Promise.all([
      getSignupMode(prisma),
      getSiteName(prisma),
      getSiteMode(prisma),
    ]);
    res.json({
      success: true,
      data: {
        signupMode: mode,
        allowSignups: isPublicSignupAllowed(mode),
        siteName,
        siteMode,
        isFreeMode: isFreeMode(siteMode),
      },
    });
  } catch (err) {
    console.warn('⚠️  signup-status fallback used:', err.message);
    res.json({
      success: true,
      data: {
        signupMode: 'admin_only',
        allowSignups: false,
        siteName: 'CricEdge',
        siteMode: 'paid',
        isFreeMode: false,
      },
    });
  }
});

// ─── REGISTER ───
router.post('/register', async (req, res) => {
  try {
    if (!(await areSignupsAllowed(prisma))) {
      return res.status(403).json({ success: false, message: 'New signups are currently disabled', code: 'SIGNUPS_DISABLED' });
    }

    const { name, email: rawEmail, password } = req.body || {};
    const email = normalizeGmailEmail(rawEmail);
    if (typeof name !== 'string' || !name.trim() || !rawEmail || typeof password !== 'string' || !password)
      return res.status(400).json({ success: false, message: 'Name, email and password required' });
    if (!email)
      return res.status(400).json({ success: false, message: GMAIL_REQUIRED_MESSAGE, code: 'GMAIL_REQUIRED' });
    if (password.length < 6)
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    if (password.length > 128)
      return res.status(400).json({ success: false, message: 'Password must be at most 128 characters' });

    const cleanName = name.trim().slice(0, 120);
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ success: false, message: 'Account already exists with this email' });

    const hashed = await bcrypt.hash(password, 10);
    const now = new Date();

    const user = await prisma.user.create({
      data: {
        name: cleanName, email, password: hashed,
        authProvider: 'local', isVerified: true, role: 'user',
        subPlanSlug: 'free', subStatus: 'active', subStartedAt: now, subAutoRenew: false
      }
    });

    const cfg = await getTrialConfig(prisma);
    const result = await grantTrialToNewUser(prisma, user.id, now);
    const freshUser = result.user || await prisma.user.findUnique({ where: { id: user.id } });

    const token = generateToken(freshUser);
    invalidateUserCache(user.id);
    clearMeCacheForUser(user.id);
    await prisma.user.update({ where: { id: user.id }, data: { activeToken: token, lastLoginAt: new Date() } });
    socketService.notifySessionReplaced(user.id, token);
    res.json({
      success: true,
      message: result.granted
        ? `Account created! ${cfg.label} free trial activated.`
        : 'Account created!',
      token,
      user: sanitizeUser(freshUser)
    });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── LOGIN ───
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password)
      return res.status(400).json({ success: false, message: 'Email and password required' });
    if (password.length > 128)
      return res.status(401).json({ success: false, message: 'Invalid credentials' });

    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || user.authProvider !== 'local' || !user.password)
      return res.status(401).json({ success: false, message: 'Invalid credentials' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ success: false, message: 'Invalid credentials' });

    if (user.status === 'banned')
      return res.status(403).json({ success: false, message: 'Your account has been banned. Contact support.' });
    if (user.status === 'suspended')
      return res.status(403).json({ success: false, message: 'Your account is suspended. Contact support.' });

    const token = generateToken(user);
    invalidateUserCache(user.id);
    clearMeCacheForUser(user.id);

    // Persist activeToken before returning so the session cannot immediately fail activeToken equality
    await prisma.user.update({ where: { id: user.id }, data: { activeToken: token, lastLoginAt: new Date() } });
    socketService.notifySessionReplaced(user.id, token);

    res.json({
      success: true,
      message: 'Login successful',
      token,
      user: sanitizeUser(user),
      trialGranted: false,
    });

    syncUserTrialState(prisma, user.id).catch(() => {});
  } catch (err) {
    if (isPoolUnavailable(err)) {
      return res.status(503).json({ success: false, message: 'Auth service temporarily unavailable', code: 'AUTH_UNAVAILABLE' });
    }
    console.error('Login error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── FORGOT PASSWORD ───
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim())
      return res.status(400).json({ success: false, message: 'Email required' });

    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    // Always return same message to prevent email enumeration
    if (!user || user.authProvider !== 'local')
      return res.json({ success: true, message: 'If this email exists, an OTP has been sent' });

    const otp = crypto.randomInt(100000, 1000000).toString();
    await prisma.user.update({
      where: { id: user.id },
      data: { otpCode: otp, otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000), otpPurpose: 'reset_password' }
    });

    await sendOTP(user.email, otp, user.name);
    res.json({ success: true, message: 'If this email exists, an OTP has been sent' });
  } catch (err) {
    console.error('Forgot password error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── VERIFY OTP ───
router.post('/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (typeof email !== 'string' || !email.trim() || typeof otp !== 'string' || !otp.trim())
      return res.status(400).json({ success: false, message: 'Email and OTP required' });

    if (isOtpLocked(email)) {
      return res.status(429).json({ success: false, message: 'Too many invalid OTP attempts. Try again in 15 minutes.' });
    }

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      recordOtpFail(email);
      return res.status(400).json({ success: false, message: 'Invalid OTP' });
    }

    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || user.otpPurpose !== 'reset_password' || !otpMatches(user.otpCode, cleanOtp)) {
      recordOtpFail(email);
      return res.status(400).json({ success: false, message: 'Invalid OTP' });
    }
    if (!user.otpExpiresAt || new Date() > user.otpExpiresAt) {
      recordOtpFail(email);
      return res.status(400).json({ success: false, message: 'OTP expired' });
    }

    clearOtpFails(email);
    const resetToken = crypto.randomBytes(32).toString('hex');
    await prisma.user.update({
      where: { id: user.id },
      data: { resetToken, resetTokenExpires: new Date(Date.now() + 30 * 60 * 1000), otpCode: null, otpExpiresAt: null }
    });
    res.json({ success: true, message: 'OTP verified', resetToken });
  } catch (err) {
    console.error('Verify OTP error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── RESET PASSWORD ───
router.post('/reset-password', async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body || {};
    if (typeof resetToken !== 'string' || !/^[a-f0-9]{64}$/i.test(resetToken.trim())
      || typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 128)
      return res.status(400).json({ success: false, message: 'Valid reset token and password (6-128 chars) required' });

    const user = await prisma.user.findFirst({
      where: { resetToken: resetToken.trim(), resetTokenExpires: { gt: new Date() } }
    });
    if (!user) return res.status(400).json({ success: false, message: 'Invalid or expired reset token' });

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: await bcrypt.hash(newPassword, 10),
        activeToken: null,
        otpCode: null, otpExpiresAt: null, otpPurpose: null,
        resetToken: null, resetTokenExpires: null
      }
    });
    invalidateUserCache(user.id);
    clearMeCacheForUser(user.id);
    socketService.notifySessionReplaced(user.id, null);
    res.json({ success: true, message: 'Password reset successful. Please login.' });
  } catch (err) {
    console.error('Reset password error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── RESEND OTP ───
router.post('/resend-otp', async (req, res) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !email.trim())
      return res.status(400).json({ success: false, message: 'Email required' });
    if (isOtpLocked(email))
      return res.status(429).json({ success: false, message: 'Too many invalid OTP attempts. Try again in 15 minutes.' });

    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || user.authProvider !== 'local')
      return res.json({ success: true, message: 'If this email exists, an OTP has been sent' });

    const otp = crypto.randomInt(100000, 1000000).toString();
    await prisma.user.update({
      where: { id: user.id },
      data: { otpCode: otp, otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000), otpPurpose: 'reset_password' }
    });
    await sendOTP(user.email, otp, user.name);
    res.json({ success: true, message: 'OTP resent to your email' });
  } catch (err) {
    console.error('Resend OTP error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── GET ME ───
const _userMeCache = new Map();
const _pendingMeRequests = new Map();
const ME_CACHE_TTL = 20000;
const ME_STALE_TTL = 15 * 60 * 1000;

function clearMeCache(token = null) {
  if (token) _userMeCache.delete(token);
  else _userMeCache.clear();
}

function clearMeCacheForUser(userId) {
  if (userId == null) return;
  for (const [k, v] of _userMeCache) {
    if (v?.user?.id === userId) _userMeCache.delete(k);
  }
}

async function resolveMeState(token, userId) {
  const cached = _userMeCache.get(token);
  if (cached && Date.now() - cached.ts < ME_CACHE_TTL) {
    return { status: 200, body: { success: true, user: cached.user } };
  }

  let user;
  try {
    try {
      user = await refreshUserSubscriptionState(prisma, userId);
    } catch (err) {
      if (isPoolUnavailable(err)) throw err;
      await new Promise(resolve => setTimeout(resolve, 150));
      user = await refreshUserSubscriptionState(prisma, userId);
    }
  } catch (dbErr) {
    console.error('⚠️ DB error in /auth/me:', dbErr.message);
    if (cached && Date.now() - cached.ts < ME_STALE_TTL) {
      return { status: 200, body: { success: true, user: cached.user } };
    }
    return { status: 503, body: { success: false, message: 'Service temporarily unavailable', code: 'AUTH_UNAVAILABLE' } };
  }

  if (!user) return { status: 404, body: { success: false, message: 'User not found' } };
  if (user.status === 'banned') {
    _userMeCache.delete(token);
    return { status: 403, body: { success: false, message: 'Account banned', code: 'ACCOUNT_BANNED' } };
  }
  if (user.status === 'suspended') {
    _userMeCache.delete(token);
    return { status: 403, body: { success: false, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' } };
  }

  // Single-session & revocation enforcement
  if (!user.activeToken || user.activeToken !== token) {
    _userMeCache.delete(token);
    return {
      status: 401,
      body: {
        success: false,
        message: 'Aapka account kisi doosre device par login ho gaya hai. Please dubara login karein.',
        code: 'SESSION_REPLACED',
      },
    };
  }

  const sanitized = sanitizeUser(user);
  _userMeCache.set(token, { user: sanitized, ts: Date.now() });
  if (_userMeCache.size > 500) {
    const now = Date.now();
    for (const [k, v] of _userMeCache) {
      if (now - v.ts >= ME_STALE_TTL) _userMeCache.delete(k);
    }
  }
  return { status: 200, body: { success: true, user: sanitized } };
}

router.get('/me', async (req, res) => {
  try {
    const { JWT_SECRET } = require('../middleware/auth');
    const jwt = require('jsonwebtoken');
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer '))
      return res.status(401).json({ success: false, message: 'No token' });

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token', code: 'INVALID_TOKEN' });
    }

    let pending = _pendingMeRequests.get(token);
    if (!pending) {
      pending = resolveMeState(token, decoded.userId).finally(() => _pendingMeRequests.delete(token));
      _pendingMeRequests.set(token, pending);
    }
    const result = await pending;
    return res.status(result.status).json(result.body);
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server auth error' });
  }
});

// ─── LOGOUT ───
router.post('/logout', optionalAuth, async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      invalidateAuthCache(token);
      clearMeCache(token);
    }
    if (req.user?.userId) {
      await prisma.user.update({
        where: { id: req.user.userId },
        data: { activeToken: null },
      });
      socketService.notifySessionReplaced(req.user.userId, null);
    }
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    res.json({ success: true });
  }
});

// ─── GOOGLE ID TOKEN VERIFY ───
router.post('/google/verify', async (req, res) => {
  try {
    const { credential } = req.body || {};
    if (typeof credential !== 'string' || !credential.trim())
      return res.status(400).json({ success: false, message: 'credential required' });
    if (process.env.NODE_ENV === 'production' && !process.env.GOOGLE_CLIENT_ID)
      return res.status(503).json({ success: false, message: 'Google sign-in not configured' });

    let googleId, email, name, avatar, emailVerified;

    {
      const { OAuth2Client } = require('google-auth-library');
      const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
      const ticket = await client.verifyIdToken({ idToken: credential.trim(), audience: process.env.GOOGLE_CLIENT_ID });
      const payload = ticket.getPayload();
      if (!payload || payload.email_verified === false) {
        return res.status(401).json({ success: false, message: 'Verified Google email required' });
      }
      ({ sub: googleId, email, name, picture: avatar, email_verified: emailVerified } = payload);
      email = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!googleId || !email) {
        return res.status(401).json({ success: false, message: 'Invalid Google credential' });
      }
    }

    let user = await prisma.user.findUnique({ where: { googleId } });
    if (!user) {
      user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
      if (user) {
        if (emailVerified !== true) {
          return res.status(401).json({ success: false, message: 'Verified Google email required to link existing account' });
        }
        user = await prisma.user.update({
          where: { id: user.id },
          data: { googleId, authProvider: 'google', avatar: user.avatar || avatar, name: name || user.name }
        });
      } else {
        if (!(await areSignupsAllowed(prisma))) {
          return res.status(403).json({ success: false, message: 'New signups are currently disabled', code: 'SIGNUPS_DISABLED' });
        }
        if (!normalizeGmailEmail(email)) {
          return res.status(400).json({ success: false, message: GMAIL_REQUIRED_MESSAGE, code: 'GMAIL_REQUIRED' });
        }
        const now = new Date();
        user = await prisma.user.create({
          data: {
            name: (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 120) : email.split('@')[0],
            email: email.toLowerCase(), googleId,
            authProvider: 'google', isVerified: true, avatar: avatar || '',
            role: 'user', subPlanSlug: 'free', subStatus: 'active', subStartedAt: now, subAutoRenew: false
          }
        });
        const result = await grantTrialToNewUser(prisma, user.id, now);
        user = result.user || await prisma.user.findUnique({ where: { id: user.id } });
      }
    }

    if (user.status === 'banned') return res.status(403).json({ success: false, message: 'Account banned. Contact support.' });
    if (user.status === 'suspended') return res.status(403).json({ success: false, message: 'Account suspended. Contact support.' });

    const { user: freshUser } = await syncUserTrialState(prisma, user.id);
    const token = generateToken(freshUser || user);
    invalidateUserCache(user.id);
    clearMeCacheForUser(user.id);
    await prisma.user.update({ where: { id: user.id }, data: { activeToken: token, lastLoginAt: new Date() } });
    socketService.notifySessionReplaced(user.id, token);
    res.json({ success: true, token, user: sanitizeUser(freshUser || user) });
  } catch (err) {
    console.error('Google verify error:', err.message);
    res.status(401).json({ success: false, message: 'Google verification failed' });
  }
});

// ─── GOOGLE AUTH (legacy redirect flow) ───
router.get('/google', (req, res, next) => {
  const passport = require('passport');
  if (!passport._strategies.google)
    return res.status(503).json({ success: false, message: 'Google OAuth not configured' });
  req.session.redirectTo = getFrontendUrl();
  passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
});

router.get('/google/callback',
  (req, res, next) => {
    const passport = require('passport');
    const frontend = getFrontendUrl();
    if (!passport._strategies.google)
      return res.redirect(`${frontend}/cricket?error=google_auth_not_configured`);
    passport.authenticate('google', (err, user, info) => {
      if (err) return res.redirect(`${frontend}/cricket?error=google_auth_failed`);
      if (!user) {
        const message = (info && info.message) || '';
        const code = info?.code === 'GMAIL_REQUIRED' ? 'gmail_required'
          : /signups are currently disabled/i.test(message) ? 'signups_disabled' : 'google_auth_failed';
        return res.redirect(`${frontend}/cricket?error=${code}`);
      }
      req.user = user;
      next();
    })(req, res, next);
  },
  async (req, res) => {
    const frontend = getFrontendUrl();
    const token = generateToken(req.user);
    invalidateUserCache(req.user.id);
    clearMeCacheForUser(req.user.id);
    try {
      await prisma.user.update({ where: { id: req.user.id }, data: { activeToken: token, lastLoginAt: new Date() } });
      socketService.notifySessionReplaced(req.user.id, token);
    } catch (err) {
      console.error('Google callback session save failed:', err.message);
      return res.redirect(`${frontend}/cricket?error=google_auth_failed`);
    }
    res.type('html').send(`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>
sessionStorage.setItem('pending_token', ${JSON.stringify(token)});
window.location.replace(${JSON.stringify(frontend)});
</script></body></html>`);
  }
);

module.exports = router;
module.exports.clearMeCache = clearMeCache;
