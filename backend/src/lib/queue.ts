import { Queue, Worker } from 'bullmq';

/**
 * Background job queues (BullMQ over TCP Redis).
 *
 * Heavy lecture processing (download, PDF/PPTX conversion, OCR/vision) runs
 * in a dedicated worker process (`src/worker.ts`) instead of competing with
 * API requests in-process. When no TCP Redis configuration is available
 * (local dev without Upstash), callers fall back to inline execution so the
 * app keeps working exactly as before.
 *
 * Connection resolution (pure, unit-tested):
 *  1. REDIS_URL (rediss://user:pass@host:port) if set
 *  2. Derived from UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
 *     (Upstash serves the same instance over TLS TCP on port 6379)
 *  3. null => queue disabled, inline fallback
 */

export const LECTURE_QUEUE_NAME = 'lecture-processing';

export interface LectureProcessingJobData {
  lectureId: string;
  userId: string;
  fileUrl: string;
}

export interface QueueConnectionConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
  tls?: Record<string, unknown>;
  maxRetriesPerRequest: null;
}

export function resolveQueueConnectionConfig(source: {
  REDIS_URL?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
}): QueueConnectionConfig | null {
  const raw = (source.REDIS_URL || '').trim();
  if (raw) {
    try {
      const url = new URL(raw);
      return {
        host: url.hostname,
        port: url.port ? Number(url.port) : 6379,
        username: url.username ? decodeURIComponent(url.username) : undefined,
        password: url.password ? decodeURIComponent(url.password) : undefined,
        ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
        maxRetriesPerRequest: null,
      };
    } catch {
      return null;
    }
  }
  const restUrl = (source.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (source.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!restUrl || !token) return null;
  try {
    const url = new URL(restUrl);
    return {
      host: url.hostname,
      port: 6379,
      username: 'default',
      password: token,
      tls: {},
      maxRetriesPerRequest: null,
    };
  } catch {
    return null;
  }
}

let lectureQueue: Queue<LectureProcessingJobData> | null = null;
let queueInitAttempted = false;

export function getLectureQueue(): Queue<LectureProcessingJobData> | null {
  if (process.env.ENABLE_JOB_QUEUE === 'false') return null;
  if (queueInitAttempted) return lectureQueue;
  queueInitAttempted = true;

  const connection = resolveQueueConnectionConfig(process.env);
  if (!connection) {
    console.warn('[Queue] No Redis TCP configuration available; lecture processing falls back to inline execution.');
    return null;
  }

  lectureQueue = new Queue<LectureProcessingJobData>(LECTURE_QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 500 },
    },
  });
  lectureQueue.on('error', (err) => {
    console.warn('[Queue] lecture-processing queue error:', err?.message || err);
  });
  return lectureQueue;
}

export interface EnqueueResult {
  queued: boolean;
  fallback: boolean;
  jobId?: string;
}

export async function enqueueLectureProcessing(data: LectureProcessingJobData): Promise<EnqueueResult> {
  const runInline = async (): Promise<EnqueueResult> => {
    const { processLectureSlidesInBackground } = await import('../services/slideProcessor');
    void processLectureSlidesInBackground(data.lectureId, data.userId, data.fileUrl);
    return { queued: false, fallback: true };
  };

  const queue = getLectureQueue();
  if (!queue) return runInline();

  try {
    const job = await queue.add('process-lecture', data, {
      // Unique per dispatch: the processor itself guards duplicate concurrent
      // runs, and a fresh id lets a re-triggered lecture actually reprocess.
      jobId: `lecture:${data.lectureId}:${Date.now()}`,
    });
    return { queued: true, fallback: false, jobId: job.id };
  } catch (err: any) {
    console.warn('[Queue] enqueue failed, falling back to inline:', err?.message || err);
    return runInline();
  }
}

export async function getLectureQueueHealth(): Promise<{
  enabled: boolean;
  mode: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
}> {
  const mode = process.env.WORKER_MODE || 'dedicated';
  const q = getLectureQueue();
  if (!q) {
    return { enabled: false, mode, waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 };
  }
  try {
    const counts = await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
    return {
      enabled: true,
      mode,
      waiting: counts.waiting || 0,
      active: counts.active || 0,
      delayed: counts.delayed || 0,
      failed: counts.failed || 0,
      completed: counts.completed || 0,
    };
  } catch {
    return { enabled: true, mode, waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 };
  }
}

export async function getLectureJobStatus(lectureId: string): Promise<any> {
  const q = getLectureQueue();
  if (!q) return { enabled: false, lectureId, state: 'queue_disabled' };
  const states = ['active', 'waiting', 'delayed', 'failed', 'completed'] as const;
  for (const state of states) {
    const jobs = await q.getJobs([state], 0, 50, true);
    const match = jobs.find((j) => j?.data?.lectureId === lectureId);
    if (match) {
      return {
        enabled: true,
        lectureId,
        state,
        jobId: match.id,
        attemptsMade: match.attemptsMade,
        failedReason: match.failedReason || null,
        timestamp: match.timestamp,
        processedOn: match.processedOn || null,
        finishedOn: match.finishedOn || null,
      };
    }
  }
  return { enabled: true, lectureId, state: 'not_found' };
}

export async function retryLectureJob(lectureId: string): Promise<{ ok: boolean; retried: boolean; reason?: string }> {
  const q = getLectureQueue();
  if (!q) return { ok: false, retried: false, reason: 'queue_disabled' };
  const failed = await q.getJobs(['failed'], 0, 100, true);
  const match = failed.find((j) => j?.data?.lectureId === lectureId);
  if (!match) return { ok: false, retried: false, reason: 'no_failed_job' };
  await match.retry();
  return { ok: true, retried: true };
}

export function shouldStartInProcessWorker(mode?: string | null): boolean {
  return mode === 'inprocess';
}

let inProcessWorker: Worker<LectureProcessingJobData> | null = null;

/**
 * Start the lecture worker inside the API process (WORKER_MODE=inprocess).
 * This is the zero-extra-cost deployment mode: the same service that accepts
 * uploads also consumes the queue, one job at a time. Jobs persist in Redis,
 * so restarts resume cleanly (BullMQ stalled-job recovery requeues in-flight
 * jobs whose lock expired). Idempotent.
 */
export function startLectureWorkerInProcess(): Worker<LectureProcessingJobData> | null {
  if (process.env.ENABLE_JOB_QUEUE === 'false') return null;
  if (inProcessWorker) return inProcessWorker;
  const connection = resolveQueueConnectionConfig(process.env);
  if (!connection) {
    console.warn('[Queue] No Redis TCP configuration; in-process worker not started (inline fallback remains).');
    return null;
  }

  try {
    inProcessWorker = new Worker<LectureProcessingJobData>(
      LECTURE_QUEUE_NAME,
      async (job) => {
        const { processLectureSlidesInBackground } = await import('../services/slideProcessor');
        await processLectureSlidesInBackground(job.data.lectureId, job.data.userId, job.data.fileUrl);
      },
      {
        connection,
        concurrency: 1,
        // Prevent hot reconnect/error storms on bad config or transient Redis issues.
        autorun: true,
      }
    );
  } catch (err: any) {
    console.warn('[Queue] Failed to start in-process worker (falling back to inline processing):', err?.message || err);
    inProcessWorker = null;
    return null;
  }

  inProcessWorker.on('completed', (job) => {
    console.log(`[Queue] in-process lecture ${job?.data?.lectureId} completed`);
  });
  inProcessWorker.on('failed', (job, err) => {
    console.warn(
      `[Queue] in-process lecture ${job?.data?.lectureId} failed (attempt ${job?.attemptsMade}):`,
      err?.message || err
    );
  });
  inProcessWorker.on('stalled', (jobId) => {
    console.warn(`[Queue] in-process lecture job stalled: ${jobId}`);
  });

  let lastErrorLog = 0;
  let errorCount = 0;
  inProcessWorker.on('error', (err) => {
    errorCount += 1;
    const now = Date.now();
    // Rate-limit noisy connection errors to avoid log storms / memory pressure.
    if (now - lastErrorLog > 30_000) {
      lastErrorLog = now;
      console.warn('[Queue] in-process worker error:', err?.message || err);
    }
    // If the worker is stuck in an unrecoverable init loop (e.g. missing dep,
    // bad auth), disable it so the API stays healthy; jobs remain queued in Redis.
    if (errorCount >= 25) {
      console.error('[Queue] in-process worker hit repeated errors; disabling worker (API remains up, inline fallback on enqueue).');
      const w = inProcessWorker;
      inProcessWorker = null;
      void w?.close(true).catch(() => {});
    }
  });

  console.log('[Queue] In-process lecture worker started (WORKER_MODE=inprocess, concurrency 1).');
  return inProcessWorker;
}

export async function closeLectureWorkerInProcess(): Promise<void> {
  if (inProcessWorker) {
    await inProcessWorker.close().catch(() => {});
    inProcessWorker = null;
  }
}

export async function closeLectureQueue(): Promise<void> {
  if (lectureQueue) {
    await lectureQueue.close().catch(() => {});
    lectureQueue = null;
    queueInitAttempted = false;
  }
}
