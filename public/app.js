const $ = (id) => document.getElementById(id);

function card(title, text, prompts) {
  const el = document.createElement('article');
  const h = document.createElement('h3');
  h.textContent = title;
  const p = document.createElement('p');
  p.style.whiteSpace = 'pre-wrap';
  p.textContent = text;
  el.append(h, p);
  if (prompts) {
    const pre = document.createElement('pre');
    pre.textContent = prompts;
    el.append(pre);
  }
  return el;
}
const lines = (o) => Object.entries(o ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n');

function render(plan) {
  $('out').replaceChildren(
    card(plan.title, lines(plan.directorBible)),
    ...(plan.characters ?? []).map((c) => card(`👤 ${c.name}`, lines(c))),
    ...(plan.locations ?? []).map((l) => card(`📍 ${l.name}`, l.description)),
    ...(plan.shots ?? []).map((s) =>
      card(`🎥 لقطة ${s.number} (${s.seconds}s)`,
        [s.location, s.framing, s.action, s.dialogue].filter(Boolean).join('\n'),
        `IMAGE: ${s.imagePrompt}\n\nVIDEO: ${s.videoPrompt}`)),
  );
}

// يجمع النص من رد البث (SSE) أو من رد JSON عادي
async function readReply(res) {
  if (!res.headers.get('content-type')?.includes('event-stream'))
    return (await res.json()).choices[0].message.content;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '', text = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += value ?? '';
    const parts = buffer.split('\n');
    buffer = done ? '' : parts.pop();
    for (const line of parts) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (!data || data === '[DONE]') continue;
      text += JSON.parse(data).choices?.[0]?.delta?.content ?? '';
    }
    $('status').textContent = `المخرج بيكتب... ${text.length} حرف`;
    if (done) return text;
  }
}

$('f').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('go').disabled = true;
  $('status').textContent = 'المخرج بيفكر...';
  try {
    const ids = ['idea', 'dialogue', 'language', 'model', 'totalSeconds', 'clipSeconds', 'aspect'];
    const res = await fetch('/api/plan', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-app-password': $('password').value },
      body: JSON.stringify(Object.fromEntries(ids.map((id) => [id, $(id).value]))),
    });
    if (!res.ok) throw new Error((await res.json()).error);
    const text = await readReply(res);
    const plan = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    render(plan);
    try { localStorage.setItem('lastPlan', JSON.stringify(plan)); } catch {}
    $('status').textContent = 'جاهز ✅';
  } catch (e) {
    $('status').textContent = `خطأ: ${e.message}`;
  } finally {
    $('go').disabled = false;
  }
});

try {
  const saved = localStorage.getItem('lastPlan');
  if (saved) render(JSON.parse(saved));
} catch {}
