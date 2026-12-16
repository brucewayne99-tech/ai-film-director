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
    pre.textContent = prompts.text;
    const use = document.createElement('button');
    use.type = 'button';
    use.textContent = 'عدّل البرومبت وولّد الصورة';
    use.onclick = () => { $('prompt').value = prompts.image; showTab('images'); };
    el.append(pre, use);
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
        { image: s.imagePrompt, text: `IMAGE: ${s.imagePrompt}\n\nVIDEO: ${s.videoPrompt}` })),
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

function showTab(name) {
  for (const id of ['images', 'film']) $(id).hidden = id !== name;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.tab === name);
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => showTab(b.dataset.tab);

async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-app-password': $('password').value },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

$('img').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('make').disabled = true;
  $('imageStatus').textContent = 'بنبعت الطلب...';
  try {
    const { task_id } = await api('/api/image', {
      prompt: $('prompt').value, model: $('imageModel').value, aspect: $('imageAspect').value,
    });
    if (!task_id) throw new Error('iCreat ما رجّع رقم مهمة');
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const data = await api('/api/result', { task_id });
      if (/FAIL|ERROR|CANCEL/i.test(data.status)) throw new Error(JSON.stringify(data).slice(0, 300));
      if (data.status === 'SUCCEEDED') {
        for (const item of [data.result].flat()) {
          const url = item.url ?? item.download_url;
          const el = card(data.costUSD != null ? `$${data.costUSD}` : 'صورة', '');
          const link = document.createElement('a');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener';
          const img = document.createElement('img');
          img.src = url;
          link.append(img);
          el.append(link);
          $('gallery').prepend(el);
        }
        $('imageStatus').textContent = 'جاهزة ✅ اضغط عليها وحمّلها';
        return;
      }
      $('imageStatus').textContent = `عم بتتولّد... ${(i + 1) * 3}ث`;
    }
    throw new Error(`طوّلت كثير، رقم المهمة: ${task_id}`);
  } catch (e) {
    $('imageStatus').textContent = `خطأ: ${e.message}`;
  } finally {
    $('make').disabled = false;
  }
});
