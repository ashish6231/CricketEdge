/**
 * services/normalizer/queue.js
 * Ingestion Queue setup using BullMQ with fallback for local dev.
 */

const { Queue, Worker } = require('bullmq');
const { getRedisClient, REDIS_URL } = require('../../shared/redis');
const { EventEmitter } = require('events');

const QUEUE_NAME = 'cricket-ingest-queue';

class InMemoryQueue extends EventEmitter {
  constructor(concurrency = 5) {
    super();
    this.name = QUEUE_NAME;
    this.handler = null;
    this.isMock = true;
    this.concurrency = concurrency;
    this._pending = [];
    this._active = 0;
  }

  _drain() {
    while (this._active < this.concurrency && this._pending.length > 0 && typeof this.handler === 'function') {
      const item = this._pending.shift();
      this._active++;
      setImmediate(async () => {
        try {
          await this.handler(item);
        } catch (err) {
          console.error('[InMemoryQueue] processing error:', err.message);
        } finally {
          this._active--;
          this._drain();
        }
      });
    }
  }

  async add(name, data, _opts = {}) {
    this._pending.push({ name, data, id: `local-${Date.now()}` });
    this._drain();
    return { id: `local-${Date.now()}` };
  }

  process(handler) {
    this.handler = handler;
    this._drain();
  }
}

let _queue = null;
let _worker = null;
const _localQueue = new InMemoryQueue(5);
let _inProcessWorkerActive = false;

function shouldUseRedisQueue() {
  if (_inProcessWorkerActive) return false;
  if (process.env.REDIS_INGEST_QUEUE === 'true') return true;
  if (!REDIS_URL) return false;
  // Single-process host runs normalizer in-process alongside scrapers; avoid serializing
  // 400KB+ snapshots through Redis BullMQ unless split across separate worker containers.
  return process.env.INGESTION_ENABLED === 'false';
}

function getIngestQueue() {
  if (_inProcessWorkerActive) return _localQueue;
  if (!shouldUseRedisQueue()) {
    return _localQueue;
  }
  if (_queue) return _queue;

  const redis = getRedisClient();
  if (REDIS_URL && !redis.isMock) {
    try {
      _queue = new Queue(QUEUE_NAME, {
        connection: redis,
        defaultJobOptions: {
          removeOnComplete: 100,
          removeOnFail: 50,
          attempts: 2,
        },
      });
      return _queue;
    } catch (e) {
      console.warn('⚠️  [BullMQ] could not initialize Redis Queue, using fallback:', e.message);
    }
  }

  return _localQueue;
}

function createIngestWorker(processHandler) {
  if (process.env.REDIS_INGEST_QUEUE !== 'true') {
    _inProcessWorkerActive = true;
    _localQueue.process(processHandler);
    console.log('✅ [Normalizer-Worker] running on in-process queue (zero Redis queue overhead).');
    return _localQueue;
  }

  const redis = getRedisClient();
  const queue = getIngestQueue();

  if (queue.isMock) {
    queue.process(processHandler);
    console.log('✅ [Normalizer-Worker] running on in-memory queue.');
    return queue;
  }

  if (_worker) return _worker;

  _worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      return await processHandler(job);
    },
    {
      connection: redis,
      concurrency: 5,
    }
  );

  _worker.on('failed', (job, err) => {
    console.warn(`⚠️  [Normalizer-Worker] job ${job?.id} failed:`, err.message);
  });

  console.log('✅ [Normalizer-Worker] BullMQ worker initialized with Redis connection.');
  return _worker;
}

module.exports = {
  getIngestQueue,
  createIngestWorker,
  QUEUE_NAME,
};
