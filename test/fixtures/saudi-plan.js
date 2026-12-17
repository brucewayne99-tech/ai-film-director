// Mocked Director plan for the core acceptance story (used by tests and the local preview).
export const STORY = 'A young adult Saudi woman wakes up in her bedroom, brushes her teeth in the bathroom, gets dressed, drives to university, and attends a lecture.';

export const PLAN = {
  title: 'Morning to Lecture', logline: 'An ordinary morning becomes a quiet portrait of independence.',
  characters: [{ key: 'noura', name: 'Noura', age: '23', identity: 'oval face, soft jawline, almond dark-brown eyes, medium skin with warm undertone, small mole under the left eye, thick natural brows',
    body: 'average height, slim', wardrobe: [
      { key: 'noura_home', description: 'loose cotton pajama set in pale sage, hair in a low messy bun', scenes: ['s1', 's2'] },
      { key: 'noura_day', description: 'open beige linen abaya over a cream blouse and wide navy trousers, soft beige chiffon shayla loosely draped, white sneakers, small gold watch', scenes: ['s3', 's4', 's5'] }] }],
  locations: [
    { key: 'bedroom', name: 'Noura\'s bedroom', description: 'Riyadh apartment bedroom, bed left of a large window with sheer curtains, wardrobe on the right, split AC high on the wall', time_of_day: 'early morning', light: 'soft window light from frame left' },
    { key: 'bathroom', name: 'Bathroom', description: 'white tiles, sink with mirror, toothbrush cup, warm light above the mirror', time_of_day: 'morning', light: 'warm vanity light' },
    { key: 'car', name: 'Inside her car', description: 'white compact SUV, beige interior, phone mount', time_of_day: 'morning', light: 'bright sun through windshield' },
    { key: 'lecture_hall', name: 'Lecture hall', description: 'tiered seating, projector screen, women\'s campus', time_of_day: 'late morning', light: 'overhead LED panels and side windows' }],
  props: [{ key: 'suv', name: 'white compact SUV', description: 'her own car', needs_reference: true }, { key: 'toothbrush', name: 'toothbrush', needs_reference: false }],
  scenes: [
    { key: 's1', title: 'Wake up', location: 'bedroom', time_of_day: 'early morning', wardrobe: { noura: 'noura_home' } },
    { key: 's2', title: 'Brush teeth', location: 'bathroom', wardrobe: { noura: 'noura_home' } },
    { key: 's3', title: 'Get dressed', location: 'bedroom', wardrobe: { noura: 'noura_day' } },
    { key: 's4', title: 'Drive', location: 'car', wardrobe: { noura: 'noura_day' } },
    { key: 's5', title: 'Lecture', location: 'lecture_hall', wardrobe: { noura: 'noura_day' } }],
  shots: [
    { key: 'sh1', scene: 's1', action: 'Noura wakes, stretches and sits up in bed', characters: ['noura'], importance: 2 },
    { key: 'sh2', scene: 's1', action: 'She looks at the morning light and smiles', characters: ['noura'], importance: 3 },
    { key: 'sh3', scene: 's2', action: 'She brushes her teeth at the sink', characters: ['noura'], props: ['toothbrush'], importance: 1 },
    { key: 'sh4', scene: 's3', action: 'She checks her outfit in the wardrobe mirror', characters: ['noura'], importance: 2 },
    { key: 'sh5', scene: 's4', action: 'She drives through Riyadh traffic', characters: ['noura'], props: ['suv'], importance: 2 },
    { key: 'sh6', scene: 's5', action: 'She takes notes and listens to the lecturer', characters: ['noura'], importance: 3, shot_size: 'MS', movement: 'static', transition: 'dissolve' }],
};
