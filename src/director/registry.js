import { LLMS } from './llms.js';

// AI Director candidates: every iCreat language model with a published model code (src/director/llms.js).
// tools/json start from what iCreat documents; "Test" measures them live and overrides these values.
export const BUILT_IN_DIRECTORS = LLMS.map((l) => ({
  model_id: l.model_id,
  label: l.label,
  provider: l.provider,
  protocol: l.protocol,
  idSource: 'confirmed',
  docs: l.docs || `https://icreat.ai/hub/models/${l.model_id}`,
  caps: { tools: l.tools === true ? true : null, json: l.structured === true ? true : null, streaming: l.streaming ?? null, reasoning: l.reasoning || null, vision: null, context: l.context ?? null },
  params: { temperature: 0.7, max_tokens: 12000 },
  price: l.price || null,
  notes: l.notes || '',
  builtIn: true,
}));

export const DEFAULT_DIRECTOR = 'gpt-6-astra-official';
