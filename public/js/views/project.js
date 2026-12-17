import { h, state, loadProject, chip } from '../core.js';
import { needProject } from './common.js';
import { directorView } from './director.js';
import { episodesView } from './episodes.js';
import { storyboardView } from './storyboard.js';
import { timelineView, audioView } from './timeline.js';
import { assetsView, charactersView } from './library.js';
import { productionView } from './production.js';

// One workspace per project: plan with the Director, then episodes, cast, shots, timeline, audio and assets.
export const TABS = [
  ['plan', 'Plan & Director', directorView],
  ['autopilot', 'Story to Film', productionView],
  ['episodes', 'Episodes', episodesView],
  ['cast', 'Cast', (ctx) => charactersView({ ...ctx, projectOnly: true })],
  ['shots', 'Shots', storyboardView],
  ['timeline', 'Timeline', timelineView],
  ['audio', 'Audio', audioView],
  ['assets', 'Assets', assetsView],
];

export async function workspaceView(ctx) {
  const b = await loadProject().catch(() => null);
  if (!b) return h('div', {}, h('div', { class: 'page-head' }, h('div', { class: 't' }, h('h1', {}, ctx.tab === 'plan' ? 'AI Director' : 'Project'), h('div', { class: 'sub' }, 'Open a project to plan and produce it.'))), needProject());
  const tab = TABS.find((t) => t[0] === ctx.tab) || TABS[0];
  const p = b.project;
  state.inWorkspace = true;
  let body;
  try { body = await tab[2](ctx); } finally { state.inWorkspace = false; }
  const pending = b.proposals.filter((x) => x.status === 'pending').length;
  return h('div', {},
    h('div', { class: 'page-head' },
      h('div', { class: 't' }, h('div', { class: 'tiny faint' }, 'Project'), h('h1', {}, p.title),
        h('div', { class: 'row', style: { marginTop: '6px', gap: '6px' } }, chip(p.aspect), p.genre ? chip(p.genre) : null, p.spicy ? chip('Spicy', 'spicy') : null,
          b.episodes?.length ? chip(`${b.episodes.length} episode${b.episodes.length > 1 ? 's' : ''}`) : null, pending ? chip(`${pending} proposal${pending > 1 ? 's' : ''} waiting`, 'gold') : null)),
      h('div', { class: 'acts' }, h('a', { class: 'btn sm', href: '#/projects' }, 'Switch'))),
    h('nav', { class: 'tabs', 'aria-label': 'Project sections' }, TABS.map(([id, label]) => h('a', { href: `#/project/${id}`, class: id === tab[0] ? 'on' : '' }, label))),
    body);
}
