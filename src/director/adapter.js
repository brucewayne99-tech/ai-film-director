import { RESPONSE_SCHEMA, extractJson } from './core.js';

// Calls a Director model through iCreat's OpenAI-compatible chat endpoint.
// The strategy depends on measured capabilities: tool calling > JSON mode > plain text with validation.
function requestBody(director, messages, strategy) {
  const p = director.params || {};
  const body = { model: director.model_id, messages, stream: false };
  if (p.temperature != null) body.temperature = Number(p.temperature);
  if (p.max_tokens) body.max_tokens = Number(p.max_tokens);
  if (p.reasoning_effort) body.reasoning_effort = p.reasoning_effort;
  if (p.extra && typeof p.extra === 'object') Object.assign(body, p.extra, { model: director.model_id, messages });
  if (strategy === 'tools') {
    body.tools = [{ type: 'function', function: { name: 'director_response', description: 'Return the Director reply and proposed studio actions.', parameters: RESPONSE_SCHEMA } }];
    body.tool_choice = { type: 'function', function: { name: 'director_response' } };
  } else if (strategy === 'json') {
    body.response_format = { type: 'json_object' };
  }
  return body;
}

export const strategyFor = (caps = {}) => (caps.tools === true ? 'tools' : caps.json === true ? 'json' : 'text');

function readReply(data, strategy) {
  const msg = data?.choices?.[0]?.message || {};
  if (strategy === 'tools') {
    const call = msg.tool_calls?.[0]?.function?.arguments;
    if (call) return typeof call === 'string' ? JSON.parse(call) : call;
  }
  return extractJson(msg.content ?? '');
}

// Claude models on iCreat use the Anthropic Messages format (/v1/messages).
function anthropicBody(director, system, messages, strategy) {
  const p = director.params || {};
  const body = { model: director.model_id, system, messages, max_tokens: Number(p.max_tokens) || 12000 };
  if (p.temperature != null) body.temperature = Number(p.temperature);
  if (p.extra && typeof p.extra === 'object') Object.assign(body, p.extra, { model: director.model_id, system, messages });
  if (strategy === 'tools') {
    body.tools = [{ name: 'director_response', description: 'Return the Director reply and proposed studio actions.', input_schema: RESPONSE_SCHEMA }];
    body.tool_choice = { type: 'tool', name: 'director_response' };
  }
  return body;
}
function readAnthropic(data, strategy) {
  const blocks = Array.isArray(data?.content) ? data.content : [];
  if (strategy === 'tools') { const t = blocks.find((b) => b.type === 'tool_use'); if (t) return t.input; }
  return extractJson(blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
}
const anthropicText = (data) => (Array.isArray(data?.content) ? data.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '');

// One call in whichever protocol the Director uses; returns { raw, text, usage }.
export async function directorCall(client, director, system, messages, { strategy = 'text' } = {}) {
  if (director.protocol === 'anthropic') {
    const data = await client.messages(anthropicBody(director, system, messages, strategy === 'json' ? 'text' : strategy));
    return { read: () => readAnthropic(data, strategy), text: anthropicText(data), usage: data.usage || null };
  }
  const body = requestBody(director, [{ role: 'system', content: system }, ...messages], strategy);
  // Stream when the model's page says it can (keeps long replies alive through iCreat's gateway).
  const stream = director.caps?.streaming === true && typeof client.chatStream === 'function';
  let data;
  const started = Date.now();
  try {
    data = stream ? await client.chatStream(body) : await client.chat(body);
  } catch (e) {
    // How long the gateway took to fail tells the causes apart in the Cloudflare logs: a few seconds = iCreat refused
    // or crashed at once; about 60 or 100 seconds = a timeout on their side (streaming should prevent that).
    console.warn('Director call failed', { model: director.model_id, status: e.status, ms: Date.now() - started, stream, retry: [502, 503, 504].includes(e.status) });
    // One more try on a gateway error (502/503/504): these come from iCreat's front door, not from a reply.
    // Director calls are short text calls, never generations, so a single retry cannot buy images or video.
    if (![502, 503, 504].includes(e.status)) throw e;
    const again = Date.now();
    try { data = stream ? await client.chatStream(body) : await client.chat(body); }
    catch (e2) { console.warn('Director retry failed', { model: director.model_id, status: e2.status, ms: Date.now() - again, stream }); throw e2; }
  }
  return { read: () => readReply(data, strategy), text: data?.choices?.[0]?.message?.content || '', usage: data.usage || null };
}

export async function runDirector({ client, director, system, context, userMessage, validate }) {
  const strategy = strategyFor(director.caps);
  const messages = [{ role: 'user', content: `${context}\n\nOWNER MESSAGE:\n${userMessage}` }];
  const usage = [];
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await directorCall(client, director, system, messages, { strategy });
    usage.push(res.usage);
    try {
      return { ...validate(res.read()), strategy, usage, attempts: attempt + 1 };
    } catch (e) {
      lastError = e;
      messages.push({ role: 'assistant', content: res.text || '(no content)' });
      messages.push({ role: 'user', content: `Your reply could not be used: ${e.message}. Reply again with only the JSON object described in the instructions.` });
    }
  }
  throw new Error(`The Director's reply was not valid JSON after a repair attempt: ${lastError.message}`);
}

// Small live checks (a few tokens each) so the studio knows what this model really supports.
export async function probeDirector(client, modelId, protocol = 'openai') {
  if (protocol === 'anthropic') return probeAnthropic(client, modelId);
  const report = { reachable: false, json: null, tools: null, errors: {} };
  const base = { model: modelId, max_tokens: 40, stream: false };
  const ask = [{ role: 'user', content: 'Reply with exactly this JSON and nothing else: {"ok": true}' }];
  try {
    const r = await client.chat({ ...base, messages: ask });
    report.reachable = true;
    report.sample = String(r?.choices?.[0]?.message?.content ?? '').slice(0, 120);
  } catch (e) { report.errors.basic = e.message; return report; }
  try {
    const r = await client.chat({ ...base, messages: ask, response_format: { type: 'json_object' } });
    report.json = extractJson(r?.choices?.[0]?.message?.content).ok === true;
  } catch (e) { report.json = false; report.errors.json = e.message; }
  try {
    const r = await client.chat({
      ...base, max_tokens: 80,
      messages: [{ role: 'user', content: 'Call the ping tool with value 1.' }],
      tools: [{ type: 'function', function: { name: 'ping', parameters: { type: 'object', properties: { value: { type: 'integer' } }, required: ['value'] } } }],
      tool_choice: { type: 'function', function: { name: 'ping' } },
    });
    report.tools = Boolean(r?.choices?.[0]?.message?.tool_calls?.[0]?.function);
  } catch (e) { report.tools = false; report.errors.tools = e.message; }
  return report;
}

async function probeAnthropic(client, modelId) {
  const report = { reachable: false, json: null, tools: null, errors: {}, protocol: 'anthropic' };
  try {
    const r = await client.messages({ model: modelId, max_tokens: 40, messages: [{ role: 'user', content: 'Reply with exactly this JSON and nothing else: {"ok": true}' }] });
    report.reachable = true;
    report.sample = anthropicText(r).slice(0, 120);
    try { report.json = extractJson(anthropicText(r)).ok === true; } catch { report.json = false; }
  } catch (e) { report.errors.basic = e.message; return report; }
  try {
    const r = await client.messages({ model: modelId, max_tokens: 80, messages: [{ role: 'user', content: 'Call the ping tool with value 1.' }],
      tools: [{ name: 'ping', input_schema: { type: 'object', properties: { value: { type: 'integer' } }, required: ['value'] } }], tool_choice: { type: 'tool', name: 'ping' } });
    report.tools = Array.isArray(r?.content) && r.content.some((b) => b.type === 'tool_use');
  } catch (e) { report.tools = false; report.errors.tools = e.message; }
  // JSON mode (response_format) is an OpenAI-format option; Claude models are steered by tools or text instead.
  if (report.json === true) report.json = null;
  return report;
}
