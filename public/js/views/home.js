import { h, pageHead, state, api, toast, guard, field, select, loadProject, loadDirectors, fmtCost, ago, chip, setBundle, confirmBox, watchJob } from '../core.js';
import { header, setupWarnings, directorLabel } from './common.js';
import { historyGrid } from './history.js';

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
  const lim = await api('GET', '/api/limits').catch(() => null);
  const recent = historyGrid({ limit: 8 });
  await recent.reload().catch(() => {});
  const tile = (href, ic, title, sub) => h('a', { class: 'card', href, style: { textDecoration: 'none', color: 'inherit', display: 'block' } },
    h('div', { style: { fontSize: '1.3rem', color: 'var(--gold2)' } }, ic), h('div', { style: { fontWeight: 700, marginTop: '4px' } }, title), h('div', { class: 'tiny muted' }, sub));
  const quick = h('div', { class: 'grid g4' },
    tile('#/project/plan', '✦', 'AI Director', 'Plan a film step by step'), tile('#/movie', '▶', 'Movie Maker', 'Generate a video clip'),
    tile('#/picture', '▧', 'Picture Maker', 'Generate or edit images'), tile('#/characters', '☺', 'Character Maker', 'Consistent characters'));
  let project = null;
  if (b) {
    const { shots, jobs, characters, episodes = [] } = b;
    const active = jobs.filter((j) => ['submitted', 'processing'].includes(j.status));
    for (const j of active) watchJob(j, () => window.dispatchEvent(new Event('afd:refresh')));
    const cost = jobs.reduce((sum, j) => sum + (j.cost_usd || 0), 0);
    const clips = episodes.reduce((n, e) => n + (Number(e.clips) || 0), 0);
    const pending = b.proposals.filter((p) => p.status === 'pending');
    const stat = (label, value) => h('div', { class: 'stat' }, h('div', { class: 'v' }, value), h('div', { class: 'l' }, label));
    const next = [
      !b.project.concept && h('a', { class: 'btn block', href: '#/project/plan' }, '✦ Develop the concept with the Director'),
      pending.length > 0 && h('a', { class: 'btn block', href: '#/project/plan' }, `Review ${pending.length} Director proposal${pending.length > 1 ? 's' : ''}`),
      h('a', { class: 'btn block', href: '#/project/episodes' }, episodes.length ? 'Continue episodes' : 'Create the first episode'),
      shots.length > 0 && h('a', { class: 'btn block ghost', href: '#/project/shots' }, 'Shots and keyframes'),
    ].filter(Boolean);
    project = h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', { style: { minWidth: 0 } }, h('div', { class: 'tiny faint' }, 'Current project'), h('h2', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, b.project.title)),
        h('a', { class: 'btn sm', href: '#/projects' }, 'Switch')),
      h('div', { class: 'grid g4' }, stat('Episodes', episodes.length), stat('Clips', clips), stat('Characters', characters.length), stat('Spent', fmtCost(cost))),
      h('div', { class: 'stack-sm', style: { marginTop: '12px' } }, next),
      active.length ? h('div', { class: 'row small muted', style: { marginTop: '10px' } }, h('span', { class: 'dot run' }), `${active.length} generation${active.length > 1 ? 's' : ''} running`) : null);
  }
  return h('div', {},
    pageHead('Dashboard', 'Your private film production studio'),
    warn,
    h('div', { class: 'stack' },
      quick,
      project || h('div', { class: 'empty' }, h('b', {}, 'Start your first film'), 'Create a project, pick an AI Director and let it plan the production with you. Or make a single clip in Movie Maker.',
        h('div', {}, h('a', { class: 'btn primary', href: '#/projects' }, 'Create a project'))),
      lim?.daily_limit_usd ? h('div', { class: 'card flat small' }, `Spent today: ${fmtCost(lim.spent_today_usd)} of your ${fmtCost(lim.daily_limit_usd)} daily limit. `, h('a', { href: '#/settings/limits' }, 'Change')) : null,
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'Recent generations'), h('a', { class: 'btn sm ghost', href: '#/history' }, 'History →')), recent.el)));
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
      location.hash = '#/project/plan';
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
        if (!(await confirmBox(`Delete "${p.title}"? Shots, script and media records of this project are removed. Characters stay in your library.`))) return;
        await api('DELETE', `/api/projects/${p.id}`); if (state.projectId === p.id) state.setProject(null); toast('Project deleted'); rerender();
      } }, 'Delete')))))
    : h('div', { class: 'empty' }, h('b', {}, 'No projects yet'), 'Create one with the form.');
  return h('div', {}, await header('Projects', 'Every film keeps its own script, characters, shots and media'), h('div', { class: 'split' }, form, list));
}
