require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaMariaDb } = require('@prisma/adapter-mariadb');
const mariadb = require('mariadb');

const connectionUrl = process.env.DATABASE_URL || '';

let pool;
if (connectionUrl.startsWith('mysql://')) {
  const url = new URL(connectionUrl);
  pool = mariadb.createPool({
    host: url.hostname,
    port: Number(url.port) || 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    // MariaDB otherwise opens the whole pool on startup, even with no users.
    // Repeated dev restarts can exhaust the host's hourly connection quota.
    connectionLimit: Math.max(1, Math.min(50, parseInt(process.env.DB_POOL_SIZE, 10) || (process.env.NODE_ENV === 'production' ? 10 : 3))),
    minimumIdle: 0,
    connectTimeout: 15000,
    // The driver caps connection setup at acquireTimeout minus 100 ms.
    // Allow the full handshake even when starting with an empty pool.
    acquireTimeout: 16000,
    // The default 250 ms ping can discard healthy remote connections.
    pingTimeout: 4000,
    // Recycle idle connections before host wait_timeout drops the socket.
    idleTimeout: 45,
    minDelayValidation: 10000,
  });
} else {
  pool = mariadb.createPool({
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: '',
    database: 'u806822518_sathi_staging',
    connectionLimit: 1,
  });
}

// Prisma reports 45028 for an empty pool. Preserve the driver's cause without
// logging connection details or repeating the same warning on every retry.
let lastPoolError;
pool.on('error', error => {
  const cause = error.cause || error;
  const code = cause.code || cause.errno || error.code || 'UNKNOWN';
  if (code === lastPoolError) return;
  lastPoolError = code;
  console.warn('[MariaDB] Pool connection failed:', code);
});
pool.on('connection', () => { lastPoolError = undefined; });
pool.once('connection', () => console.log(`✅ MariaDB connected (${Math.round(process.uptime() * 1000)} ms since start)`));

// MariaDB 11.8+ binary prepared statements (`execute`) fail on Prisma's
// `LIKE CONCAT('%', ?, '%')` with errno 1267 (utf8mb4_unicode_ci vs utf8mb4_bin).
// Using the text protocol (`query`) avoids that prepared-statement collation bug.
const adapter = new PrismaMariaDb(pool, { useTextProtocol: true });

let prisma = new PrismaClient({
  adapter,
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

if(process.env.OTEL_EXPORTER_OTLP_ENDPOINT && process.env.OTEL_SDK_DISABLED!=='true') {
  const {trace,SpanStatusCode}=require('@opentelemetry/api');
  const tracer=trace.getTracer('cricedge-database');
  prisma=prisma.$extends({query:{$allOperations:async({model,operation,args,query})=>
    tracer.startActiveSpan(`db.${model||'raw'}.${operation}`,async span=>{
      span.setAttributes({'db.system':'mariadb','db.operation.name':operation,...(model?{'db.collection.name':model}:{})});
      try{return await query(args)}
      catch(error){span.setStatus({code:SpanStatusCode.ERROR});throw error}
      finally{span.end()}
    })}});
}

module.exports = prisma;
