require('../config/runtime');
const { PrismaClient } = require('@prisma/client');
const { PrismaMariaDb } = require('@prisma/adapter-mariadb');
const mariadb = require('mariadb');
const { connectionQuotaGuard } = require('./connectionQuota');
const { poolSize } = require('./poolSize');

const connectionUrl = process.env.DATABASE_URL || '';

let pool;
if (connectionUrl.startsWith('mysql://')) {
  const url = new URL(connectionUrl);
  const connectionLimit = poolSize(process.env);
  console.log(`Database pool limit: ${connectionLimit} per process`);
  pool = mariadb.createPool({
    host: url.hostname,
    port: Number(url.port) || 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    connectionLimit,
    // The driver otherwise pre-opens the entire pool and replaces sessions
    // closed by the host, even when no queries are running.
    minimumIdle: 0,
    connectTimeout: 4000,
    acquireTimeout: 5000,
    pingTimeout: 2000,
    // MariaDB measures idleTimeout in seconds, unlike the timeouts above.
    idleTimeout: Math.max(1, parseInt(process.env.DB_POOL_IDLE_SECONDS, 10) || 300),
    minDelayValidation: 2000,
  });
} else {
  pool = mariadb.createPool({
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: '',
    database: 'u806822518_sathi_staging',
    connectionLimit: 1,
    minimumIdle: 0,
  });
}

// MariaDB 11.8+ binary prepared statements (`execute`) fail on Prisma's
// `LIKE CONCAT('%', ?, '%')` with errno 1267 (utf8mb4_unicode_ci vs utf8mb4_bin).
// Using the text protocol (`query`) avoids that prepared-statement collation bug.
const adapter = new PrismaMariaDb(pool, { useTextProtocol: true, disposeExternalPool: true });

let prisma = new PrismaClient({
  adapter,
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
}).$extends(connectionQuotaGuard(pool));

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
