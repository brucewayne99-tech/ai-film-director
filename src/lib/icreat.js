const BASE = 'https://api.icreat.ai/v1';

export class ProviderError extends Error {
  constructor(status, message, ambiguous = false) { super(message); this.status = status; this.ambiguous = ambiguous; }
}

// Thin client for the documented iCreat endpoints:
//   POST /chat/completions (OpenAI-compatible), POST /task/submit/{model}, POST /task/result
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
      throw new ProviderError(res.status, `iCreat ${res.status}: ${redact(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}`, res.status >= 500);
    }
    return data;
  }
  return {
    chat: (body) => call('chat/completions', body, { timeoutMs: 280_000 }),
    submit: (modelId, body, headers) => call(`task/submit/${modelId}`, body, { timeoutMs: 60_000, headers: headers || {} }),
    // Anthropic-format endpoint used by iCreat's Claude models.
    messages: (body) => call('messages', body, { timeoutMs: 280_000, headers: { 'anthropic-version': '2023-06-01' } }),
    result: (taskId) => call('task/result', { task_id: String(taskId) }, { timeoutMs: 30_000 }),
    // Some model-specific iCreat docs expose a separate result-fetch endpoint.
    getResult: (taskId) => call('task/get-result', { task_id: String(taskId) }, { timeoutMs: 30_000 }),
    // Not documented by iCreat; used only as a best-effort discovery hint.
    listModels: () => call('models', null, { method: 'GET', timeoutMs: 15_000 }),
  };
}
