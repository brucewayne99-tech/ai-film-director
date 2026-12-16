// Built-in AI Director candidates: language models listed in iCreat's docs (synced 2026-12-16).
// Capabilities start as unknown; the "Test" action measures them against the live API and stores the result.
// Users can add any other model ID (for example a Spicy language model from their console) in Settings.

const DOCS = 'https://icreat.ai/hub/docs/llm/';
const d = (model_id, label, provider, opts = {}) => ({
  model_id, label, provider,
  idSource: opts.idSource || 'docs-url',
  docs: DOCS + (opts.doc || model_id),
  caps: { tools: null, json: null, streaming: opts.streaming ?? null, reasoning: opts.reasoning ?? null, vision: opts.vision ?? null, context: opts.context ?? null },
  params: { temperature: 0.7, max_tokens: 12000 },
  notes: opts.notes || '',
  builtIn: true,
});

export const BUILT_IN_DIRECTORS = [
  d('gpt-6-astra-official', 'GPT 6 Astra', 'OpenAI', { notes: 'Default planning model of the previous Studio V2 build.' }),
  d('deepseek-v4-flash', 'DeepSeek V4 Flash 0731', 'DeepSeek', { idSource: 'confirmed', streaming: true, reasoning: true, context: 1_000_000, notes: 'OpenAI-compatible chat, streaming and extended thinking documented.' }),
  d('deepseek-v4-pro', 'DeepSeek V4 Pro 0813', 'DeepSeek'),
  d('deepseek-v4.1-flash', 'DeepSeek V4.1 Flash', 'DeepSeek', { context: 1_048_576, notes: 'iCreat lists from $0.24 per million tokens.' }),
  d('deepseek-v4-1-flash-261017', 'DeepSeek V4.1 Flash 1017', 'DeepSeek'),
  d('kimi-k3', 'Kimi K3', 'Moonshot AI', { idSource: 'confirmed', streaming: true, reasoning: true, context: 1_000_000 }),
  d('kimi-k3.1-pro', 'Kimi K3.1 Pro', 'Moonshot AI'),
  d('qwen3.5-omni-plus', 'Qwen 3.5 Omni Plus', 'Alibaba', { idSource: 'confirmed', streaming: true, vision: true }),
  d('qwen3.8-max', 'Qwen 3.8 Max', 'Alibaba'),
  d('glm-5.3', 'GLM 5.3', 'Z.ai'),
  d('MiniMax-M3', 'MiniMax M3', 'MiniMax'),
  d('hy4-preview', 'Tencent Hy4 Preview', 'Tencent'),
  d('claude-sonnet-5', 'Claude Sonnet 5 Economy', 'Anthropic', { idSource: 'confirmed' }),
  d('claude-sonnet-5-5-official', 'Claude Sonnet 5.5', 'Anthropic'),
  d('claude-opus-5-5-official', 'Claude Opus 5.5', 'Anthropic'),
  d('gpt-6.2-astra-official', 'GPT 6.2 Astra', 'OpenAI'),
  d('gemini-4-argon', 'Gemini 4 Argon', 'Google'),
];

export const DEFAULT_DIRECTOR = 'gpt-6-astra-official';
