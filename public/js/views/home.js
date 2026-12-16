import { h, state, api, toast, guard, field, select, loadProject, loadDirectors, fmtCost, ago, chip, setBundle, confirmBox, watchJob } from '../core.js';
import { header, setupWarnings, directorLabel } from './common.js';

export function loginView() {
  const pass = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Studio password' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Enter studio');
  return h('div', { class: 'login' }, h('form', { class: 'card', onsubmit: (e) => {
    e.preventDefault();
    guard(btn, async () => {
      const { token } = await api('POST', '/api/login', { password: pass.value });
      state.setToken(token);
      location.hash = '#/dashboard';
      window.dispatchEvent(new Event('afd:refresh'));
    });
  } },
  h('div', { class: 'brand', style: { padding: 0, marginBottom: '16px' } }, h('i', {}, '✦'), 'AI FILM DIRECTOR'),
  h('h1', { style: { marginBottom: '6px' } }, 'Welcome back'),
  h('p', { class: 'muted small' }, 'Your private film production studio.'),
  field('Password', pass), btn));
}

export async function dashboardView() {
  const b = await loadProject().catch(() => null);
  const warn = setupWarnings();
  if (!b) {
    return h('div', {}, await header('Dashboard', 'Your production at a glance'), warn,
      h('div', { class: 'empty', style: { marginTop: '12px' } }, h('b', {}, 'Start your first film'), 'Write an idea, pick an AI Director and let it plan the production.',
        h('div', { style: { marginTop: '14px' } }, h('a', { class: 'btn primary', href: '#/projects' }, 'Create a project'))));
  }
  const { project, shots, jobs, characters } = b;
  const count = (st) => shots.filter((s) => s.status === st).length;
  const withKf = shots.filter((s) => s.keyframe_asset).length, withVid = shots.filter((s) => s.video_asset).length;
  const active = jobs.filter((j) => ['submitted', 'processing'].includes(j.status));
  for (const j of active) watchJob(j, () => window.dispatchEvent(new Event('afd:refresh')));
  const cost = jobs.reduce((s, j) => s + (j.cost_usd || 0), 0);
  const pct = (n) => (shots.length ? Math.round((n / shots.length) * 100) : 0);
  const stat = (label, value, sub) => h('div', { class: 'card' }, h('div', { class: 'small muted' }, label), h('div', { style: { fontSize: '1.5rem', fontWeight: 700 } }, value), sub && h('div', { class: 'tiny faint' }, sub));
  const pending = b.proposals.filter((p) => p.status === 'pending');
  return h('div', {}, await header(project.title, `${project.genre || 'Genre not set'} · ${project.aspect} · Director: ${await directorLabel(project.director_model)}`), warn,
    h('div', { class: 'grid g3', style: { gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' } },
      stat('Shots planned', shots.length), stat('Keyframes', `${withKf}/${shots.length}`, `${pct(withKf)}%`), stat('Videos', `${withVid}/${shots.length}`, `${pct(withVid)}%`),
      stat('Approved', count('approved')), stat('Characters', characters.length), stat('Spend (returned by iCreat)', fmtCost(cost))),
    h('div', { class: 'grid g2', style: { marginTop: '12px' } },
      h('div', { class: 'card' }, h('h2', {}, 'Next steps'),
        h('div', { class: 'stack' },
          !project.concept && h('a', { class: 'btn block', href: '#/director' }, '✦ Develop the concept with the Director'),
          pending.length > 0 && h('a', { class: 'btn block', href: '#/director' }, `Review ${pending.length} Director proposal${pending.length > 1 ? 's' : ''}`),
          shots.length > 0 && withKf < shots.length && h('a', { class: 'btn block', href: '#/storyboard' }, 'Generate missing keyframes'),
          withKf > 0 && withVid < shots.length && h('a', { class: 'btn block', href: '#/storyboard' }, 'Animate approved keyframes'),
          withVid > 0 && h('a', { class: 'btn block', href: '#/timeline' }, 'Arrange and export on the timeline'),
          h('a', { class: 'btn block ghost', href: '#/characters' }, 'Manage characters'))),
      h('div', { class: 'card' }, h('h2', {}, 'Generation jobs'),
        jobs.length ? h('div', { class: 'list' }, jobs.slice(0, 8).map((j) => h('div', { class: 'row between' },
          h('div', {}, h('div', { class: 'small' }, j.model_id), h('div', { class: 'tiny faint' }, `${j.task_type} · ${ago(j.created_at)}${j.error ? ` · ${j.error.slice(0, 90)}` : ''}`)),
          h('div', { class: 'row' }, chip(j.status), j.cost_usd != null ? h('span', { class: 'tiny muted' }, fmtCost(j.cost_usd)) : null))))
          : h('p', { class: 'muted small' }, 'No generations yet.'))));
}

export async function projectsView({ rerender }) {
  const { projects } = await api('GET', '/api/projects');
  const { directors, default: def } = await loadDirectors();
  const title = h('input', { placeholder: 'e.g. The Last Train Home' });
  const desc = h('textarea', { placeholder: 'One or two lines about the film, ad or campaign (optional)' });
  const genre = h('input', { placeholder: 'Leave empty: the Director decides' });
  const aspect = select(['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'], '9:16');
  const dir = select(directors.map((d) => [d.model_id, `${d.label}${d.status === 'tested' ? ' ✓' : ''}`]), def);
  const lang = h('input', { value: 'العربية' });
  const spicy = h('input', { type: 'checkbox' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Create project');
  const form = h('form', { class: 'card', onsubmit: (e) => {
    e.preventDefault();
    guard(btn, async () => {
      const b = await api('POST', '/api/projects', { title: title.value, description: desc.value, genre: genre.value, aspect: aspect.value, director_model: dir.value, language: lang.value, spicy: spicy.checked });
      setBundle(b); state.setProject(b.project.id); state.bundle = b;
      location.hash = '#/director';
    });
  } }, h('h2', {}, 'New project'), field('Title', title), field('Description', desc), h('div', { class: 'grid g2' }, field('Genre', genre), field('Aspect ratio', aspect)),
  h('div', { class: 'grid g2' }, field('AI Director', dir, 'You can switch Directors any time.'), field('Language', lang)),
  h('label', { class: 'toggle spicy', style: { marginBottom: '12px' } }, spicy, h('span', {}, h('b', {}, 'Spicy Mode'), h('div', { class: 'tiny muted' }, 'Creative-direction preference. Your wording is kept; the selected iCreat model applies its own policy.'))), btn);

  const list = projects.length ? h('div', { class: 'grid auto' }, projects.map((p) => h('div', { class: 'card', style: { borderColor: p.id === state.projectId ? 'var(--gold)' : '' } },
    h('h3', {}, p.title), h('div', { class: 'tiny muted' }, `${p.genre || 'No genre'} · ${p.aspect} · ${p.shots} shots · ${p.assets} assets · ${fmtCost(p.cost)}`),
    h('div', { class: 'tiny faint' }, `Updated ${ago(p.updated_at)}`),
    h('div', { class: 'row', style: { marginTop: '10px' } },
      h('button', { class: 'btn sm primary', onclick: () => { state.setProject(p.id); location.hash = '#/dashboard'; } }, p.id === state.projectId ? 'Open (current)' : 'Open'),
      h('button', { class: 'btn sm danger', onclick: async () => {
        if (!confirmBox(`Delete "${p.title}"? Shots, script and media records of this project are removed. Characters stay in your library.`)) return;
        await api('DELETE', `/api/projects/${p.id}`); if (state.projectId === p.id) state.setProject(null); toast('Project deleted'); rerender();
      } }, 'Delete')))))
    : h('div', { class: 'empty' }, h('b', {}, 'No projects yet'), 'Create one with the form.');
  return h('div', {}, await header('Projects', 'Every film keeps its own script, characters, shots and media'), h('div', { class: 'split' }, form, list));
}
