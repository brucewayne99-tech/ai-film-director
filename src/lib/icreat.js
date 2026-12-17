const BASE = 'https://api.icreat.ai/v1';

export class ProviderError extends Error {
  constructor(status, message, ambiguous = false) { super(message); this.status = status; this.ambiguous = ambiguous; }
}

// Thin client for the documented iCreat endpoints:
//   POST /chat/completions (OpenAI-compatible), POST /task/submit/{model}, POST /task/result
// iCreat's front door answers 502/503/504 with a bare "error code: 502" page when the service behind it fails or is
// too slow. Say that in plain words.
function gatewayText(status, detail) {
  if (![502, 503, 504].includes(status)) return '';
  if (typeof detail === 'string' && !/^\s*(error code: \d+|<)/i.test(detail) && detail.length > 3) return '';
  return `iCreat's server had a temporary problem (${status}) and did not answer. Please try again in a minute.`;
}

export function icreat(env) {
  const key = env.ICREAT_API_KEY;
  const redact = (s) => String(s).split(key || '\u0000').join('[redacted]');
  async function call(path, body, { method = 'POST', timeoutMs = 120_000, headers = {} } = {}) {
    let res;
    try {
      res = await fetch(`${BASE}/${path}`, {
        method,
        headers: { ...headers, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      // The request may or may not have reached iCreat: never retry billable calls automatically.
      throw new ProviderError(0, `Could not reach iCreat (${redact(e.message)})`, true);
    }
    const raw = await res.text();
    let data;
    try { data = JSON.parse(raw); } catch { data = { raw: raw.slice(0, 600) }; }
    if (!res.ok) {
      const detail = data?.error?.message || data?.error || data?.message || data?.raw || res.statusText;
      throw new ProviderError(res.status, gatewayText(res.status, detail) || `iCreat ${res.status}: ${redact(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}`, res.status >= 500);
    }
    return data;
  }
  // Streaming chat (OpenAI-style server-sent events). Long Director replies (a whole film plan, with reasoning)
  // can outlast iCreat's gateway when nothing is sent back for a long time, which shows up as "502". Streaming keeps
  // the connection busy. The chunks are assembled into the same shape as a normal reply. If iCreat answers without
  // a stream, the reply is read normally.
  async function chatStream(body, { timeoutMs = 280_000 } = {}) {
    let res;
    try {
      res = await fetch(`${BASE}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ProviderError(0, `Could not reach iCreat (${redact(e.message)})`, true);
    }
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.includes('event-stream') || !res.body) {
      const raw = await res.text();
      let data;
      try { data = JSON.parse(raw); } catch { data = { raw: raw.slice(0, 600) }; }
      if (!res.ok) {
        const detail = data?.error?.message || data?.error || data?.message || data?.raw || res.statusText;
        throw new ProviderError(res.status, gatewayText(res.status, detail) || `iCreat ${res.status}: ${redact(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}`, res.status >= 500);
      }
      return data;
    }
    let content = '', usage = null, buf = '';
    const tools = [];
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    const handle = (line) => {
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let j; try { j = JSON.parse(payload); } catch { return; }
      if (j.error) throw new ProviderError(502, `iCreat stream error: ${redact(j.error.message || JSON.stringify(j.error)).slice(0, 400)}`, true);
      if (j.usage) usage = j.usage;
      const d = j.choices?.[0]?.delta || {};
      if (typeof d.content === 'string') content += d.content;
      for (const tc of d.tool_calls || []) {
        const i = tc.index ?? 0;
        tools[i] ||= { type: 'function', function: { name: '', arguments: '' } };
        if (tc.function?.name) tools[i].function.name = tc.function.name;
        if (tc.function?.arguments) tools[i].function.arguments += tc.function.arguments;
      }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, nl).trim()); buf = buf.slice(nl + 1); }
    }
    if (buf.trim()) handle(buf.trim());
    return { choices: [{ message: { role: 'assistant', content, ...(tools.length && { tool_calls: tools }) } }], usage };
  }
  return {
    chat: (body) => call('chat/completions', body, { timeoutMs: 280_000 }),
    chatStream,
    submit: (modelId, body, headers) => call(`task/submit/${modelId}`, body, { timeoutMs: 60_000, headers: headers || {} }),
    // Anthropic-format endpoint used by iCreat's Claude models.
    messages: (body) => call('messages', body, { timeoutMs: 280_000, headers: { 'anthropic-version': '2023-06-01' } }),
    result: (taskId) => call('task/result', { task_id: String(taskId) }, { timeoutMs: 30_000 }),
    // Not documented by iCreat; used only as a best-effort discovery hint.
    listModels: () => call('models', null, { method: 'GET', timeoutMs: 15_000 }),
  };
}
