import * as dotenv from 'dotenv';
import * as path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env.local') });
dotenv.config(); // fallback to .env if needed

const envSchema = z.object({
  PORT: z.string().default('8000'),
  NODE_ENV: z.string().default('development'),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  GROQ_API_KEY: z.string().min(1),
  MISTRAL_API_KEY: z.string().optional(),
  HUGGINGFACE_API_KEY: z.string().optional(),
  COHERE_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
  CLOUDFLARE_AI_API_KEY: z.string().optional(),
  PAYSTACK_SECRET_KEY: z.string().min(1),
  PAYSTACK_WEBHOOK_SECRET: z.string().min(1),
  UPSTASH_REDIS_REST_URL: z.string().url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
  // Job queue (BullMQ over TCP Redis). REDIS_URL wins; otherwise derived from
  // the Upstash REST credentials above. Absent/unreachable => inline fallback.
  REDIS_URL: z.string().optional(),
  ENABLE_JOB_QUEUE: z.enum(['true', 'false']).default('true'),
  // 'dedicated' = separate worker service (src/worker.ts, paid tier);
  // 'inprocess' = worker runs inside the API process (free-tier friendly,
  // concurrency capped at 1 to protect API responsiveness).
  WORKER_MODE: z.enum(['inprocess', 'dedicated']).default('dedicated'),
  JOB_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  CONVERTER_URL: z.string().url(),
  CONVERTER_SECRET: z.string().optional(),
  MUX_WEBHOOK_SECRET: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
});

// This will crash the server immediately if a required variable is missing.
export const env = envSchema.parse(process.env);
