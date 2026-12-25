import express from 'express';
import { env } from './config/env';
import { corsMiddleware } from './middleware/cors';
import { requestLogger, logger } from './middleware/requestLogger';
import { errorHandler } from './middleware/errorHandler';
import { botGuard } from './middleware/botGuard';
import { telemetryMiddleware } from './middleware/telemetry';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

// Route imports
import aiRoutes from './routes/ai';
import coursesRoutes from './routes/courses';
import lecturesRoutes from './routes/lectures';
import notesRoutes from './routes/notes';
import flashcardsRoutes from './routes/flashcards';
import quizzesRoutes from './routes/quizzes';
import quotaRoutes from './routes/quota';
import paymentsRoutes from './routes/payments';
import cardsRoutes from './routes/cards';
import avatarRoutes from './routes/avatar';
import paystackWebhook from './routes/webhooks/paystack';
import muxWebhook from './routes/webhooks/mux';
import adminProvidersRoutes from './routes/admin/providers';
import adminUsersRoutes from './routes/admin/users';
import adminRoutes from './routes/admin';
import settingsRoutes from './routes/settings';
import wellbeingRoutes from './routes/wellbeing';
import cronRoutes from './routes/cron';
import searchRoutes from './routes/search';
import pastPapersRoutes from './routes/past-papers';
import translateRoutes from './routes/translate';
import billingRoutes from './routes/billing';
import drillsRouter from './routes/drills';
import calendarRoutes from './routes/calendar';
import examFocusRoutes from './routes/exam-focus';
import {
  startLectureWorkerInProcess,
  closeLectureWorkerInProcess,
  closeLectureQueue,
  shouldStartInProcessWorker,
} from './lib/queue';

const HEALTH_PATHS = new Set(['/ping', '/api/health']);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Global CORS Middleware - MUST precede all route and limiter middleware so 429/500/OPTIONS always carry CORS headers
app.use(corsMiddleware);
app.options('*', corsMiddleware);

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// Health checks must respond before any rate-limiting or auth middleware
// so uptime monitors never get blocked by their own polling.
app.get('/ping', (_req, res) => res.status(200).json({ status: 'ok' }));
app.get('/api/health', async (_req, res) => {
  let queue: any = { enabled: false };
  try {
    const { getLectureQueueHealth } = await import('./lib/queue');
    queue = await getLectureQueueHealth();
  } catch {
    // queue health is best-effort
  }
  res.status(200).json({ status: 'ok', queue });
});

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => HEALTH_PATHS.has(req.path),
  // Key authenticated traffic by JWT subject (bucketing only — signature is
  // still verified downstream) so students behind one campus NAT IP do not
  // share a single 1000-request budget.
  keyGenerator: (req) => {
    try {
      const auth = req.headers.authorization;
      if (auth?.startsWith('Bearer ')) {
        const payload = JSON.parse(
          Buffer.from(auth.slice(7).split('.')[1] || '', 'base64url').toString('utf8')
        ) as { sub?: string };
        if (payload?.sub) return `user:${payload.sub}`;
      }
    } catch {
      // fall through to IP bucket
    }
    return req.ip || 'unknown';
  },
}));

app.use(botGuard);

// Defensive rewrite for client configurations that include duplicate /api prefixes
app.use((req, _res, next) => {
  if (req.url.startsWith('/api/api/')) {
    req.url = req.url.replace(/^\/api\/api\//, '/api/');
  }
  next();
});

app.use(requestLogger);

// Webhooks need raw body for signature verification — must come before express.json()
app.use('/api/webhooks/paystack', express.raw({ type: 'application/json' }), paystackWebhook);
app.use('/api/webhooks/mux', express.raw({ type: 'application/json' }), muxWebhook);

app.use(express.json());
app.use(telemetryMiddleware);

// API Routes
app.use('/api/ai', aiRoutes);
app.use('/api/courses', coursesRoutes);
app.use('/api/lectures', lecturesRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/v1/past-questions', pastPapersRoutes);
app.use('/api/past-papers', pastPapersRoutes);
app.use('/api/flashcards', flashcardsRoutes);
app.use('/api/quizzes', quizzesRoutes);
app.use('/api/drills', drillsRouter);
app.use('/api/search', searchRoutes);
app.use('/api/quota', quotaRoutes);
app.use('/api/payments', paymentsRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/cards', cardsRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/exam-focus', examFocusRoutes);
app.use('/api/users/me', avatarRoutes);

// Admin API Routes
app.use('/api/admin/providers', adminProvidersRoutes);
app.use('/api/admin/users', adminUsersRoutes); // Existing old routes
app.use('/api/admin', adminRoutes); // New unified router
app.use('/api/settings', settingsRoutes);
app.use('/api/translate', translateRoutes);

// Global Error Handler
app.use(errorHandler);

const PORT = Number(env.PORT) || 8000;
const server = app.listen(PORT, '0.0.0.0', () => {
  logger.info(`Backend server is running on http://0.0.0.0:${PORT} in ${env.NODE_ENV} mode.`);
  // WORKER_MODE=inprocess runs the lecture queue worker inside this API
  // process (free-tier deployments without a paid background worker).
  if (shouldStartInProcessWorker(env.WORKER_MODE)) {
    startLectureWorkerInProcess();
  }
});

// Graceful drain & signal handling for container orchestrators (Render, Railway, Docker, K8s)
function gracefulShutdown(signal: string) {
  logger.info(`Received ${signal}. Draining active HTTP connections...`);
  server.close(async () => {
    await closeLectureWorkerInProcess().catch(() => {});
    await closeLectureQueue().catch(() => {});
    logger.info('HTTP server closed successfully. Process exiting.');
    process.exit(0);
  });

  // Force close if connections fail to drain within 10 seconds
  setTimeout(() => {
    logger.error('Forced shutdown: active connections did not drain in time.');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
