import { h, api, loadProject, pageHead, chip } from '../core.js';
import { genPanel } from './studio.js';
import { historyGrid } from './history.js';

// Picture Maker and Movie Maker: prompt-first workspaces. The generator stays on the left (top on phones),
// recent results from this Studio on the right (below on phones).
async function makerView(kind) {
  const b = await loadProject().catch(() => null);
  const panel = await genPanel({ kind, compact: true, onChange: () => recent.reload() });
  const recent = historyGrid({ kind, limit: 12, compactPaging: true });
  await recent.reload();
  const video = kind === 'video';
  return h('div', {},
    pageHead(video ? 'Movie Maker' : 'Picture Maker', video ? 'Text, image and reference to video. Pick a model, describe the shot, generate.' : 'Text to image, editing and multi-reference images.',
      [b ? h('a', { class: 'chip gold', href: '#/project/plan' }, '🎬 ', b.project.title) : h('span', { class: 'chip' }, 'No project: results go to History'), b?.project.spicy ? chip('Spicy', 'spicy') : null].filter(Boolean)),
    h('div', { class: 'split' },
      h('section', { class: 'card', 'aria-label': 'Generator' }, panel),
      h('section', { class: 'card', 'aria-label': 'Recent results' },
        h('div', { class: 'card-head' }, h('h2', {}, `Recent ${video ? 'videos' : 'images'}`), h('a', { class: 'btn sm ghost', href: `#/history?kind=${kind}` }, 'All history →')),
        recent.el)));
}

export const pictureMakerView = () => makerView('image');
export const movieMakerView = () => makerView('video');
export { api };
