import { Worker } from 'bullmq';
import { env } from './config/env';
import {
  LECTURE_QUEUE_NAME,
  resolveQueueConnectionConfig,
  type LectureProcessingJobData,
} from './lib/queue';
import { processLectureSlidesInBackground } from './services/slideProcessor';

/**
 * Background worker entrypoint (Render Background Worker / separate process).
 * Consumes the lecture-processing queue so heavy conversion/OCR work never
 * competes with API requests. Run: `pnpm --filter @unistudy/backend run worker`
 */

const connection = resolveQueueConnectionConfig({
  REDIS_URL: env.REDIS_URL,
  UPSTASH_REDIS_REST_URL: env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: env.UPSTASH_REDIS_REST_TOKEN,
});

if (!connection) {
  console.error(
    '[Worker] No Redis TCP configuration available. Set REDIS_URL, or ' +
      'UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN (TCP is derived from them). Exiting.'
  );
  process.exit(1);
}

const worker = new Worker<LectureProcessingJobData>(
  LECTURE_QUEUE_NAME,
  async (job) => {
    await processLectureSlidesInBackground(job.data.lectureId, job.data.userId, job.data.fileUrl);
  },
  { connection, concurrency: env.JOB_WORKER_CONCURRENCY }
);

worker.on('completed', (job) => {
  console.log(`[Worker] lecture ${job?.data?.lectureId} completed`);
});
worker.on('failed', (job, err) => {
  console.warn(
    `[Worker] lecture ${job?.data?.lectureId} failed (attempt ${job?.attemptsMade}):`,
    err?.message || err
  );
});
worker.on('error', (err) => {
  console.warn('[Worker] worker error:', err?.message || err);
});

console.log(
  `[Worker] lecture-processing worker started (concurrency ${env.JOB_WORKER_CONCURRENCY})`
);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Worker] ${signal} received, closing worker…`);
  await worker.close().catch(() => {});
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
