import { h, $, state, api, toast } from './core.js';
import { loginView, dashboardView, projectsView } from './views/home.js';
import { workspaceView } from './views/project.js';
import { pictureMakerView, movieMakerView } from './views/maker.js';
import { characterMakerView } from './views/library.js';
import { historyView } from './views/history.js';
import { settingsHub } from './views/settings.js';
import { intelligenceView } from './views/intelligence.js';

// Main navigation. Project tools (episodes, shots, timeline, audio, assets) live inside the project workspace.
const NAV = [
  ['dashboard', '◉', 'Dashboard', dashboardView],
  ['projects', '▤', 'Projects', projectsView],
  ['director', '✦', 'AI Director', (ctx) => workspaceView({ ...ctx, tab: 'plan' })],
  ['movie', '▶', 'Movie Maker', movieMakerView],
  ['picture', '▧', 'Picture Maker', pictureMakerView],
  ['characters', '☺', 'Character Maker', characterMakerView],
  ['history', '◷', 'History', historyView],
  ['intelligence', '✧', 'Director Intelligence', intelligenceView],
  ['settings', '⚙', 'Settings', settingsHub],
];
const MOBILE = [['director', 'Director'], ['movie', 'Movie'], ['picture', 'Picture'], ['history', 'History']];

// Older links keep working.
const ALIASES = {
  image: 'picture', video: 'movie', models: 'settings/models', instructions: 'settings/instructions',
  autopilot: 'project/autopilot', episodes: 'project/episodes', storyboard: 'project/shots', timeline: 'project/timeline', audio: 'project/audio', assets: 'project/assets',
};

function parseRoute() {
  let path = location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard';
  const [head, ...rest] = path.split('/');
  if (ALIASES[head]) {
    path = [ALIASES[head], ...rest].join('/');
    history.replaceState(null, '', `#/${path}${location.hash.includes('?') ? `?${location.hash.split('?')[1]}` : ''}`);
  }
  const parts = path.split('/');
  return { name: parts[0], sub: parts[1] || '', rest: parts.slice(2) };
}

function moreSheet() {
  const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) bg.remove(); } },
    h('div', { class: 'sheet' }, h('div', { class: 'sheet-head' }, h('h2', {}, 'Studio'), h('button', { class: 'btn sm ghost icon', onclick: () => bg.remove(), 'aria-label': 'Close' }, '✕')),
      h('div', { class: 'grid g2' }, NAV.map(([id, ic, label]) => h('a', { class: 'btn', style: { justifyContent: 'flex-start' }, href: `#/${id}`, onclick: () => bg.remove() }, `${ic}  ${label}`)),
        h('a', { class: 'btn', style: { justifyContent: 'flex-start' }, href: '#/project/autopilot', onclick: () => bg.remove() }, '✦▶  Story to Film'),
        h('a', { class: 'btn', style: { justifyContent: 'flex-start' }, href: '#/project/episodes', onclick: () => bg.remove() }, '▶▶  Episodes'),
        h('a', { class: 'btn', style: { justifyContent: 'flex-start' }, href: '#/project/assets', onclick: () => bg.remove() }, '▦  Project assets'))));
  document.body.append(bg);
}

let renderToken = 0;
async function render() {
  const route = parseRoute();
  const app = $('#app');
  if (!state.token || route.name === 'login') { app.replaceChildren(loginView()); return; }
  const isProject = route.name === 'project';
  const entry = isProject ? ['projects', '', '', (ctx) => workspaceView({ ...ctx, tab: route.sub || 'plan' })] : NAV.find((n) => n[0] === route.name) || NAV[0];
  const active = isProject && route.sub === 'plan' ? 'director' : entry[0];
  const mine = ++renderToken;
  const body = h('main', {}, h('div', { class: 'row', style: { padding: '40px 0' } }, h('span', { class: 'spin' }), ' Loading…'));
  app.replaceChildren(h('div', { class: 'shell' },
    h('nav', { class: 'side', 'aria-label': 'Main' }, h('div', { class: 'brand' }, h('i', {}, '✦'), 'AI FILM DIRECTOR'),
      NAV.map(([id, ic, label]) => h('a', { href: `#/${id}`, class: id === active ? 'on' : '' }, h('span', { class: 'ic' }, ic), label)),
      h('div', { class: 'grow' }),
      state.health?.version ? h('div', { class: 'tiny faint', style: { padding: '8px 12px' } }, state.health.version) : null),
    body,
    h('nav', { class: 'bottom', 'aria-label': 'Main' },
      MOBILE.map(([id, label]) => { const n = NAV.find((x) => x[0] === id); return h('a', { href: `#/${id}`, class: id === active ? 'on' : '' }, h('span', { class: 'ic' }, n[1]), label); }),
      h('button', { onclick: moreSheet, class: MOBILE.some(([id]) => id === active) ? '' : 'on' }, h('span', { class: 'ic' }, '☰'), 'More'))));
  try {
    const view = await entry[3]({ rerender: render, route });
    if (mine === renderToken) body.replaceChildren(view);
  } catch (e) {
    if (mine === renderToken) body.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Something went wrong'), h('p', { class: 'muted' }, e.message), h('button', { class: 'btn', onclick: render }, 'Try again')));
  }
}

let lastPath = '';
window.addEventListener('hashchange', () => {
  document.querySelectorAll('.sheet-bg').forEach((x) => x.remove());
  const path = location.hash.split('?')[0];
  render().then(() => { if (path !== lastPath) window.scrollTo(0, 0); lastPath = path; });
});
window.addEventListener('afd:refresh', render);

// Files are private. Make sure this browser holds the media cookie before any image loads
// (sessions that signed in before files became private only have the token).
(async () => {
  if (state.token) await api('POST', '/api/session', {}).catch(() => {});
  api('GET', '/api/health').then((hlt) => { state.health = hlt; }).catch(() => toast('Server not reachable', 'err'));
  lastPath = location.hash.split('?')[0];
  render();
})();
