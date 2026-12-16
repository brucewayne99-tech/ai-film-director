import { h, $, state, api, toast } from './core.js';
import { loginView, dashboardView, projectsView } from './views/home.js';
import { directorView } from './views/director.js';
import { storyboardView } from './views/storyboard.js';
import { imageStudioView, videoStudioView } from './views/studio.js';
import { timelineView, audioView } from './views/timeline.js';
import { modelsView, assetsView, charactersView, settingsView } from './views/library.js';
import { episodesView } from './views/episodes.js';
import { instructionsView } from './views/instructions.js';

const NAV = [
  ['dashboard', '◉', 'Dashboard', dashboardView],
  ['director', '✦', 'AI Director', directorView],
  ['episodes', '▶▶', 'Episodes', episodesView],
  ['image', '▧', 'Image Studio', imageStudioView],
  ['video', '▶', 'Video Studio', videoStudioView],
  ['models', '◈', 'Model Library', modelsView],
  ['characters', '☺', 'Character Lab', charactersView],
  ['assets', '▦', 'Asset Library', assetsView],
  ['projects', '▤', 'Projects', projectsView],
  ['storyboard', '▣', 'Storyboard', storyboardView],
  ['timeline', '═', 'Timeline', timelineView],
  ['audio', '♪', 'Audio Studio', audioView],
  ['instructions', '✎', 'Director Instructions', instructionsView],
  ['settings', '⚙', 'Settings', settingsView],
];
const MOBILE = ['dashboard', 'director', 'episodes', 'image'];

function moreSheet() {
  const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) bg.remove(); } },
    h('div', { class: 'sheet' }, h('h2', {}, 'All sections'),
      h('div', { class: 'grid g2' }, NAV.map(([id, ic, label]) => h('a', { class: 'btn', href: `#/${id}`, onclick: () => bg.remove() }, `${ic}  ${label}`)))));
  document.body.append(bg);
}

let renderToken = 0;
async function render() {
  const route = (location.hash.replace(/^#\/?/, '') || 'dashboard').split(/[/?]/)[0];
  const app = $('#app');
  if (!state.token || route === 'login') { app.replaceChildren(loginView()); return; }
  const entry = NAV.find((n) => n[0] === route) || NAV[0];
  const mine = ++renderToken;
  const body = h('main', {}, h('div', { class: 'row', style: { padding: '40px 0' } }, h('span', { class: 'spin' }), ' Loading…'));
  app.replaceChildren(h('div', { class: 'shell' },
    h('nav', { class: 'side' }, h('div', { class: 'brand' }, h('i', {}, '✦'), 'AI FILM DIRECTOR'),
      NAV.map(([id, ic, label]) => h('a', { href: `#/${id}`, class: id === entry[0] ? 'on' : '' }, h('span', { class: 'ic' }, ic), label))),
    body,
    h('nav', { class: 'bottom' },
      MOBILE.map((id) => { const n = NAV.find((x) => x[0] === id); return h('a', { href: `#/${id}`, class: id === entry[0] ? 'on' : '' }, h('span', { class: 'ic' }, n[1]), n[2].replace(' Studio', '').replace('AI ', '')); }),
      h('button', { onclick: moreSheet, class: MOBILE.includes(entry[0]) ? '' : 'on' }, h('span', { class: 'ic' }, '☰'), 'More'))));
  try {
    const view = await entry[3]({ rerender: render });
    if (mine === renderToken) body.replaceChildren(view);
  } catch (e) {
    if (mine === renderToken) body.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Something went wrong'), h('p', { class: 'muted' }, e.message), h('button', { class: 'btn', onclick: render }, 'Try again')));
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => { document.querySelectorAll('.sheet-bg').forEach((x) => x.remove()); render(); });
window.addEventListener('afd:refresh', render);
// Files are private: make sure this browser has the media cookie (older sessions signed in before it existed).
if (state.token) api('POST', '/api/session', {}).catch(() => {});
api('GET', '/api/health').then((hlt) => { state.health = hlt; }).catch(() => toast('Server not reachable', 'err'));
render();
