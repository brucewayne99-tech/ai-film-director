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

export async function runDirector({ client, director, system, context, userMessage, validate }) {
  const strategy = strategyFor(director.caps);
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: `${context}\n\nOWNER MESSAGE:\n${userMessage}` },
  ];
  const usage = [];
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const data = await client.chat(requestBody(director, messages, strategy));
    usage.push(data.usage || null);
    let raw;
    try {
      raw = readReply(data, strategy);
      return { ...validate(raw), strategy, usage, attempts: attempt + 1 };
    } catch (e) {
      lastError = e;
      const content = data?.choices?.[0]?.message?.content || '';
      messages.push({ role: 'assistant', content: content || '(no content)' });
      messages.push({ role: 'user', content: `Your reply could not be used: ${e.message}. Reply again with only the JSON object described in the instructions.` });
    }
  }
  throw new Error(`The Director's reply was not valid JSON after a repair attempt: ${lastError.message}`);
}

// Small live checks (a few tokens each) so the studio knows what this model really supports.
export async function probeDirector(client, modelId) {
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
