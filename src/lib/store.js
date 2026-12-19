import { all, first, parse } from './db.js';

// Loads everything the Director and the UI need for one project.
export async function loadProject(db, id) {
  const project = await first(db, 'SELECT * FROM projects WHERE id = ?', id);
  if (!project) return null;
  for (const k of ['concept', 'bible', 'script']) project[k] = parse(project[k]);
  project.spicy = Boolean(project.spicy);
  const [characters, refs, locations, shots, continuity, assets, jobs, timeline, messages, proposals] = await Promise.all([
    all(db, 'SELECT c.* FROM characters c JOIN project_characters pc ON pc.character_id = c.id WHERE pc.project_id = ? ORDER BY c.name', id),
    all(db, 'SELECT r.* FROM character_refs r JOIN project_characters pc ON pc.character_id = r.character_id WHERE pc.project_id = ? ORDER BY r.created_at', id),
    all(db, 'SELECT * FROM locations WHERE project_id = ? ORDER BY name', id),
    all(db, 'SELECT * FROM shots WHERE project_id = ? ORDER BY position', id),
    all(db, 'SELECT * FROM continuity WHERE project_id = ? ORDER BY created_at DESC', id),
    all(db, 'SELECT * FROM assets WHERE project_id = ? ORDER BY created_at DESC LIMIT 300', id),
    all(db, 'SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 200', id),
    all(db, 'SELECT * FROM timeline WHERE project_id = ? ORDER BY track, position', id),
    all(db, 'SELECT * FROM director_messages WHERE project_id = ? ORDER BY created_at DESC LIMIT 40', id),
    all(db, "SELECT * FROM proposals WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200", id),
  ]);
  return {
    project,
    characters: characters.map((c) => ({ ...c, traits: parse(c.traits, {}), locked: Boolean(c.locked), refs: refs.filter((r) => r.character_id === c.id) })),
    locations: locations.map((l) => ({ ...l, data: parse(l.data, {}) })),
    shots: shots.map((s) => ({ ...s, data: parse(s.data, {}) })),
    continuity,
    assets: assets.map((a) => ({ ...a, meta: parse(a.meta, {}) })),
    jobs: jobs.map((j) => ({ ...j, request: parse(j.request, {}), result: parse(j.result) })),
    timeline: timeline.map((t) => ({ ...t, data: parse(t.data, {}) })),
    messages: messages.reverse().map((m) => ({ ...m, data: parse(m.data, {}) })),
    proposals: proposals.map((p) => ({ ...p, action: parse(p.action, {}) })),
  };
}
