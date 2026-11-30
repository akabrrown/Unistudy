export const GEMINI_CANDIDATE_MODELS = [
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash',
  'gemini-1.5-flash-8b',
  'gemini-1.5-pro',
] as const;

export const GROQ_FAST_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'allam-2-7b',
  'llama-3.1-8b-instant',
] as const;

export const GROQ_SMART_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'allam-2-7b',
  'llama-3.3-70b-versatile',
] as const;

export const GROQ_VISION_MODELS = [
  'llama-3.2-11b-vision-preview',
  'llama-3.2-90b-vision-preview',
] as const;

export const MISTRAL_VISION_MODELS = [
  'pixtral-12b-2409',
  'pixtral-large-latest',
] as const;

export const OPENROUTER_VISION_MODELS = [
  'google/gemini-2.0-flash-001',
  'google/gemini-flash-1.5',
  'meta-llama/llama-3.2-11b-vision-instruct',
  'qwen/qwen-2.5-vl-72b-instruct',
] as const;

export const OPENROUTER_CANDIDATE_MODELS = [
  'google/gemini-2.0-flash-001',
  'google/gemini-flash-1.5',
  'meta-llama/llama-3.3-70b-instruct',
  'qwen/qwen-2.5-72b-instruct',
] as const;

export const AGENTROUTER_CANDIDATE_MODELS = [
  'meta-llama/llama-3.3-70b-instruct',
  'gpt-4o-mini',
  'claude-3-5-sonnet',
  'gpt-4o',
  'deepseek-r1',
  'auto',
] as const;
