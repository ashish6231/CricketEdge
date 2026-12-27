require('./scripts/fix-agent-base');
require('dotenv').config();
const tracing = require('./lib/tracing');

const fs = require('fs');
const express = require('express');
const http = require('http');
const cors = require('cors');
const compression = require('compression');
const path = require('path');
const session = require('express-session');
const { requestTiming, recordVital } = require('./middleware/performance');
const { setStaticCacheHeaders } = require('./lib/staticCaching');

const rateLimit = require('express-rate-limit');
const authRoutes = require('./routes/auth');
const subscriptionRoutes = require('./routes/subscription');
const adminRoutes = require('./routes/admin');
const cricketRoutes = require('./routes/cricket');
const { verifyToken } = require('./middleware/auth');
const dataCache = require('./services/dataCache');
const prisma = require('./db/prisma');
const { setIo } = require('./socketInstance');
const { getAllowedOrigins } = require('./lib/publicUrl');
const { expireAllTrials } = require('./lib/subscriptionAccess');
const telegramRoutes = require('./routes/telegram');
const telegramService = require('./services/telegramService');

const allowedOrigins = getAllowedOrigins();
const ingestionEnabled = process.env.INGESTION_ENABLED !== 'false';
const {REDIS_URL,getRedisClient,getCacheRedisClient}=require('./shared/redis');
const {RedisSessionStore}=require('./lib/redisSessionStore');

const app = express();
app.disable('x-powered-by');
// Railway/Vercel sit behind a reverse proxy — required for rate-limit + sessions
app.set('trust proxy', 1);

// Core HTTP security headers (no third-party dependency required)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
const server = http.createServer(app);
const io = new (require('socket.io').Server)(server, {
  cors: {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) cb(null, true);
      else cb(null, false);
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
  // Express compression does not cover WebSocket frames. Match bundles can be
  // hundreds of KB, so compress Socket.IO payloads larger than 1 KB as well.
  perMessageDeflate: {
    threshold: 1024,
    clientNoContextTakeover: true,
    serverNoContextTakeover: true,
  },
  httpCompression: {
    threshold: 1024,
  },
  pingTimeout: 60000,
  pingInterval: 25000,
});
const socketService = require('./services/socketService');
let socketRedisClients=[];
if(REDIS_URL) {
  const {createAdapter}=require('@socket.io/redis-adapter');
  const pub=getRedisClient().duplicate(),sub=pub.duplicate();
  pub.on('error',()=>{});sub.on('error',()=>{});
  socketRedisClients=[pub,sub];
  io.adapter(createAdapter(pub,sub));
}
const apiBroadcast = require('./services/api-broadcast');
const tllWorker = require('./services/scraper-tennisliveload');
const crexWorker = require('./services/scraper-crex');
const normalizer = require('./services/normalizer');

setIo(io);
socketService.init(io);
apiBroadcast.init(); // Redis pub/sub bridge — no io arg needed, delegates to socketService

// ─── MIDDLEWARE ───
// Gzip all responses — biggest win for 3G/4G clients
app.use(compression({ threshold: 1024 }));
app.use(requestTiming);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    // Do not throw — Express would turn this into HTTP 500
    return cb(null, false);
  },
  credentials: true,
  exposedHeaders: ['Server-Timing', 'X-Request-ID'],
}));
app.use('/api/admin/payment-settings', express.json({ limit: '800kb' }));
app.use(express.json({ limit: '50kb' }));

// Express trusts 1 proxy hop (Railway/Vercel) so req.ip resolves the real client IP safely
const clientIp = (req) => req.ip || 'unknown';
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: clientIp,
  validate: { keyGeneratorIpFallback: false },
  skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many attempts, try again after 15 minutes' }
})
const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  keyGenerator: clientIp,
  validate: { keyGeneratorIpFallback: false },
  skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many OTP requests, try again after 10 minutes' }
})
const telegramInitLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  keyGenerator: clientIp,
  validate: { keyGeneratorIpFallback: false },
  skip: () => process.env.NODE_ENV === 'test',
  message: { success: false, message: 'Too many Telegram verification attempts, try again shortly' }
})
const adminLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, keyGenerator: clientIp, validate: { keyGeneratorIpFallback: false }, message: { success: false, message: 'Too many admin requests' } })
app.use(session({
  ...(REDIS_URL ? {store:new RedisSessionStore(getCacheRedisClient())} : {}),
  secret: process.env.SESSION_SECRET || (() => { throw new Error('SESSION_SECRET env var not set!'); })(),
  resave: false,
  saveUninitialized: false,
    cookie: {
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'lax' : 'lax',
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000,
  }
}));

try {
  const passport = require('./config/passport');
  app.use(passport.initialize());
  app.use(passport.session());
} catch {
  console.log('⚠️  Passport not configured');
}

// ─── ROUTES ───
app.post('/api/performance', rateLimit({ windowMs:60000, max:60 }), recordVital);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/google/verify', authLimiter);
app.use('/api/auth/forgot-password', otpLimiter);
app.use('/api/auth/verify-otp', otpLimiter);
app.use('/api/auth/resend-otp', otpLimiter);
app.use('/api/auth/reset-password', otpLimiter);
app.use('/api/telegram/initiate', telegramInitLimiter);
app.use('/api/admin', adminLimiter);
// Only routes which may use SubscriptionPaymentRequest need the startup DDL.
let paymentMigration;
app.use(['/api/admin/dashboard', '/api/admin/payment-requests', '/api/subscription/payment-requests'], async (_req, res, next) => {
  if (paymentMigration) {
    try { await paymentMigration; }
    catch { return res.status(503).json({ success: false, message: 'Payment storage unavailable' }); }
  }
  next();
});
app.use('/api/auth', authRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/telegram', telegramRoutes);
app.use('/api', cricketRoutes);

app.get('/api/health', async (req, res) => {
  // Always 200 so platform health checks only reflect the HTTP process; feed
  // freshness is reported separately for the UI and monitoring.
  let feeds = null;
  try { feeds = await require('./services/feedHealth').getHealth(); } catch { /* report without feeds */ }
  res.set('Cache-Control', 'no-store');
  // Public endpoint: expose freshness only, never upstream error text/hostnames.
  const publicFeeds = feeds && Object.fromEntries(Object.entries(feeds.feeds).map(([feed, item]) =>
    [feed, { status: item.status, stale: item.stale, lastSuccessAt: item.lastSuccessAt, ageMs: item.ageMs }]));
  res.json({ success: true, status: 'OK', dataStale: Boolean(feeds?.stale), feeds: publicFeeds || null, staleAfterMs: feeds?.staleAfterMs });
});

app.get('/api/user/subscription', verifyToken, (req, res) => {
  res.json({ success: true, userId: req.user.userId, plan: req.user.plan || 'free' });
});

// ─── SUBSCRIPTION AUTO-ACTIVATION (every 1 hour) ───
if(ingestionEnabled)setInterval(async () => {
  try {
    const now = new Date();

    const expiredWithQueued = await prisma.user.findMany({
      where: {
        subPlanSlug: 'pro', subStatus: 'active',
        subExpiresAt: { lte: now }, queuedStatus: 'pending'
      },
      select:{id:true,email:true,queuedBillingCycle:true,queuedPlanId:true},
    });

    for (const user of expiredWithQueued) {
      const newExpiresAt = new Date();
      if (user.queuedBillingCycle === 'yearly') newExpiresAt.setFullYear(newExpiresAt.getFullYear() + 1);
      else newExpiresAt.setMonth(newExpiresAt.getMonth() + 1);

      await prisma.userSubscription.updateMany({
        where: { userId: user.id, planSlug: 'pro', status: 'active' },
        data: { startedAt: now, expiresAt: newExpiresAt, paidAt: now }
      });

      await prisma.user.update({
        where: { id: user.id },
        data: {
          subPlanId: user.queuedPlanId, subPlanSlug: 'pro', subStatus: 'active',
          subStartedAt: now, subExpiresAt: newExpiresAt, subAutoRenew: true,
          queuedPlanId: null, queuedPlanSlug: null, queuedBillingCycle: null,
          queuedAmount: null, queuedStatus: null, queuedPurchasedAt: null
        }
      });
      console.log(`🔄 Auto-activated queued Pro for ${user.email}`);
    }

    await prisma.user.updateMany({
      where: {
        subPlanSlug: 'pro', subStatus: 'active',
        subExpiresAt: { lte: now }, queuedStatus: { not: 'pending' }
      },
      data: { subStatus: 'expired', subPlanSlug: 'free' }
    });

    await expireAllTrials(prisma);
  } catch (err) {
    console.error('❌ Subscription auto-activation error:', err.message);
  }
}, 60 * 60 * 1000);

// Serve frontend only if dist exists (API-only Railway deploy is OK)
const distCandidates = [
  path.join(__dirname, '../frontend/dist'),
  path.join(__dirname, '../client/dist'),
];
const staticDir = distCandidates.find(d => fs.existsSync(path.join(d, 'index.html')));
if (staticDir) {
  app.use(express.static(staticDir, { setHeaders: setStaticCacheHeaders }));
  app.get('/cricket', (req, res) => {
    const queryStart = req.originalUrl.indexOf('?');
    res.redirect(301, queryStart < 0 ? '/' : '/' + req.originalUrl.slice(queryStart));
  });
  const publicSections = ['/toss', '/session', '/tennis'];
  const accountSections = ['/login', '/admin', '/profile', '/subscription'];
  const appShell = fs.existsSync(path.join(staticDir, 'app.html')) ? 'app.html' : 'index.html';

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ success: false, detail: 'Not found' });
    }
    res.set('Cache-Control', 'no-cache');
    const route = req.path.replace(/\/+$/, '');
    const isAccount = accountSections.includes(route);
    const routeShell = isAccount ? 'account.html' : publicSections.includes(route) ? route.slice(1) + '.html' : appShell;
    if (isAccount) res.set('X-Robots-Tag', 'noindex, follow');
    const file = fs.existsSync(path.join(staticDir, routeShell)) ? routeShell : appShell;
    res.sendFile(path.join(staticDir, file), (err) => {
      if (err) res.status(404).json({ error: 'Not found' });
    });
  });
}

const PORT = process.env.PORT || 5000;
let stopLeagueRegistry;
let shuttingDown = false;
let shutdownComplete = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received, shutting down...`);
  tllWorker?.stop();
  crexWorker?.stop();
  stopLeagueRegistry?.();
  normalizer?.stop();
  telegramService.stopBotPoller();

  server.close(async closeError => {
    if (shutdownComplete) return;
    shutdownComplete = true;

    if (closeError) {
      console.error('HTTP server shutdown failed:', closeError.message);
    }
    try {
      await tracing.shutdown();
      await Promise.all(socketRedisClients.map(client=>client.quit()));
      await prisma.$disconnect();
    } catch (error) {
      console.error('Prisma shutdown failed:', error.message);
      closeError ||= error;
    }
    process.exit(closeError ? 1 : 0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

const feed = require('./services/normalizer/normalizer');
const elapsed = () => Math.round(process.uptime() * 1000);

async function startFeeds() {
  await feed.syncCachedState();
  if (!ingestionEnabled || shuttingDown) return;
  normalizer.start();
  const startup = tllWorker.start();
  crexWorker.start();
  telegramService.startBotPoller();
  await startup;
}

async function initializeDatabase() {
  // Give the scraper session and foreground requests priority over maintenance.
  if (process.argv.includes('--migrate-payments')) {
    paymentMigration = require('./scripts/migrate_subscription_payments').migrateSubscriptionPayments(prisma);
    try {
      await paymentMigration;
      console.log(`✅ Payment storage ready (${elapsed()} ms)`);
    } catch (error) {
      console.error('Subscription payment migration failed:', error.code || error.name);
      process.exit(1);
    }
    paymentMigration = null;
  }
  if (shuttingDown) return;
  try {
    // This read warms the connection and all three settings in one round trip.
    await require('./lib/siteSettings').getPublicSettings(prisma);
    console.log(`✅ MariaDB settings ready (${elapsed()} ms)`);
  } catch (error) {
    console.warn('⚠️  Settings warmup failed:', error.code || error.name);
  }
  if (shuttingDown) return;
  const registry = require('./services/leagueRegistry').startLeagueRegistry(prisma, feed, ingestionEnabled);
  const seed = require('./seedAdmin').seedDatabase();
  stopLeagueRegistry = await registry;
  if (shuttingDown) stopLeagueRegistry?.();
  await seed;
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ Port ${PORT} already in use.`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, '0.0.0.0', () => {
  const { getApiPublicUrl, getFrontendUrl } = require('./lib/publicUrl');
  console.log(`🏏 CricEdge HTTP ready on port ${PORT} (${elapsed()} ms)`);
  console.log(`   API: ${getApiPublicUrl()}`);
  console.log(`   Frontend: ${getFrontendUrl()}`);
  console.log(`   CORS: ${allowedOrigins.join(', ')}`);

  startFeeds().catch(error => console.warn('⚠️  Feed startup failed:', error.code || error.name));
  initializeDatabase().catch(error => console.warn('⚠️  DB initialization failed:', error.code || error.name));
});
