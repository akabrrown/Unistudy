"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const env_1 = require("./config/env");
const cors_1 = require("./middleware/cors");
const requestLogger_1 = require("./middleware/requestLogger");
const errorHandler_1 = require("./middleware/errorHandler");
const botGuard_1 = require("./middleware/botGuard");
const telemetry_1 = require("./middleware/telemetry");
const helmet_1 = __importDefault(require("helmet"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
// Route imports
const ai_1 = __importDefault(require("./routes/ai"));
const courses_1 = __importDefault(require("./routes/courses"));
const lectures_1 = __importDefault(require("./routes/lectures"));
const notes_1 = __importDefault(require("./routes/notes"));
const flashcards_1 = __importDefault(require("./routes/flashcards"));
const quizzes_1 = __importDefault(require("./routes/quizzes"));
const quota_1 = __importDefault(require("./routes/quota"));
const payments_1 = __importDefault(require("./routes/payments"));
const cards_1 = __importDefault(require("./routes/cards"));
const avatar_1 = __importDefault(require("./routes/avatar"));
const paystack_1 = __importDefault(require("./routes/webhooks/paystack"));
const mux_1 = __importDefault(require("./routes/webhooks/mux"));
const providers_1 = __importDefault(require("./routes/admin/providers"));
const users_1 = __importDefault(require("./routes/admin/users"));
const admin_1 = __importDefault(require("./routes/admin"));
const settings_1 = __importDefault(require("./routes/settings"));
const search_1 = __importDefault(require("./routes/search"));
const past_papers_1 = __importDefault(require("./routes/past-papers"));
const translate_1 = __importDefault(require("./routes/translate"));
const billing_1 = __importDefault(require("./routes/billing"));
const drills_1 = __importDefault(require("./routes/drills"));
const calendar_1 = __importDefault(require("./routes/calendar"));
const exam_focus_1 = __importDefault(require("./routes/exam-focus"));
const queue_1 = require("./lib/queue");
const HEALTH_PATHS = new Set(['/ping', '/api/health']);
const app = (0, express_1.default)();
app.set('trust proxy', 1);
app.disable('x-powered-by');
// Global CORS Middleware - MUST precede all route and limiter middleware so 429/500/OPTIONS always carry CORS headers
app.use(cors_1.corsMiddleware);
app.options('*', cors_1.corsMiddleware);
app.use((0, helmet_1.default)({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));
// Health checks must respond before any rate-limiting or auth middleware
// so uptime monitors never get blocked by their own polling.
app.get('/ping', (_req, res) => res.status(200).json({ status: 'ok' }));
app.get('/api/health', (_req, res) => res.status(200).json({ status: 'ok' }));
app.use((0, express_rate_limit_1.default)({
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
                const payload = JSON.parse(Buffer.from(auth.slice(7).split('.')[1] || '', 'base64url').toString('utf8'));
                if (payload?.sub)
                    return `user:${payload.sub}`;
            }
        }
        catch {
            // fall through to IP bucket
        }
        return req.ip || 'unknown';
    },
}));
app.use(botGuard_1.botGuard);
// Defensive rewrite for client configurations that include duplicate /api prefixes
app.use((req, _res, next) => {
    if (req.url.startsWith('/api/api/')) {
        req.url = req.url.replace(/^\/api\/api\//, '/api/');
    }
    next();
});
app.use(requestLogger_1.requestLogger);
// Webhooks need raw body for signature verification — must come before express.json()
app.use('/api/webhooks/paystack', express_1.default.raw({ type: 'application/json' }), paystack_1.default);
app.use('/api/webhooks/mux', express_1.default.raw({ type: 'application/json' }), mux_1.default);
app.use(express_1.default.json());
app.use(telemetry_1.telemetryMiddleware);
// API Routes
app.use('/api/ai', ai_1.default);
app.use('/api/courses', courses_1.default);
app.use('/api/lectures', lectures_1.default);
app.use('/api/notes', notes_1.default);
app.use('/api/v1/past-questions', past_papers_1.default);
app.use('/api/past-papers', past_papers_1.default);
app.use('/api/flashcards', flashcards_1.default);
app.use('/api/quizzes', quizzes_1.default);
app.use('/api/drills', drills_1.default);
app.use('/api/search', search_1.default);
app.use('/api/quota', quota_1.default);
app.use('/api/payments', payments_1.default);
app.use('/api/billing', billing_1.default);
app.use('/api/cards', cards_1.default);
app.use('/api/calendar', calendar_1.default);
app.use('/api/exam-focus', exam_focus_1.default);
app.use('/api/users/me', avatar_1.default);
// Admin API Routes
app.use('/api/admin/providers', providers_1.default);
app.use('/api/admin/users', users_1.default); // Existing old routes
app.use('/api/admin', admin_1.default); // New unified router
app.use('/api/settings', settings_1.default);
app.use('/api/translate', translate_1.default);
// Global Error Handler
app.use(errorHandler_1.errorHandler);
const PORT = Number(env_1.env.PORT) || 8000;
const server = app.listen(PORT, '0.0.0.0', () => {
    requestLogger_1.logger.info(`Backend server is running on http://0.0.0.0:${PORT} in ${env_1.env.NODE_ENV} mode.`);
    // WORKER_MODE=inprocess runs the lecture queue worker inside this API
    // process (free-tier deployments without a paid background worker).
    if ((0, queue_1.shouldStartInProcessWorker)(env_1.env.WORKER_MODE)) {
        (0, queue_1.startLectureWorkerInProcess)();
    }
});
// Graceful drain & signal handling for container orchestrators (Render, Railway, Docker, K8s)
function gracefulShutdown(signal) {
    requestLogger_1.logger.info(`Received ${signal}. Draining active HTTP connections...`);
    server.close(async () => {
        await (0, queue_1.closeLectureWorkerInProcess)().catch(() => { });
        await (0, queue_1.closeLectureQueue)().catch(() => { });
        requestLogger_1.logger.info('HTTP server closed successfully. Process exiting.');
        process.exit(0);
    });
    // Force close if connections fail to drain within 10 seconds
    setTimeout(() => {
        requestLogger_1.logger.error('Forced shutdown: active connections did not drain in time.');
        process.exit(1);
    }, 10_000).unref();
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
