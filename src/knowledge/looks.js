// Look and body choices offered to the owner when a character's appearance is not described.
// These are owner-selectable options covering a wide range (skin depth, hair, features, makeup style), never a rule
// that a nationality has one face: the owner picks, and the picked text becomes the character's locked identity.
// Labels are bilingual because the owner works in Arabic and English. All characters are adults (21+).

export const LOOKS = [
  { key: 'gulf_glam', label: 'Gulf glam', ar: 'خليجي فخم', text: 'oval face with high cheekbones, large dark-brown almond eyes lined with black kohl and long lashes, thick bold groomed black brows, straight refined nose, full lips in a nude-brown lipstick, warm olive-tan skin with a satin finish, long thick glossy black hair, soft contour and Gulf-style glam makeup' },
  { key: 'soft_natural', label: 'Soft natural', ar: 'ناعم طبيعي', text: 'soft heart-shaped face, warm light wheat-toned skin with visible natural texture, gently arched dark-brown brows, honey-brown eyes, small rounded nose, medium natural lips, long soft dark-brown waves, minimal fresh makeup' },
  { key: 'bronze', label: 'Bronze beauty', ar: 'سمراء برونزية', text: 'defined cheekbones and a slim jaw, deep bronze-brown skin with a warm golden glow, almond dark eyes with subtle winged liner, full natural brows, full lips with a soft gloss, long black curly hair, warm glowing makeup' },
  { key: 'fair_elegant', label: 'Fair and elegant', ar: 'بيضاء أنيقة', text: 'long oval face with a refined jaw, fair skin with a warm undertone and a few faint beauty marks, hazel-green eyes, straight dark brows, slim straight nose, defined medium lips in rose, sleek straight dark hair to the shoulders, polished elegant makeup' },
  { key: 'hijabi_modern', label: 'Modern hijabi', ar: 'محجبة عصرية', text: 'round soft face, medium tan skin with a fresh glow, large dark eyes with winged liner and lashes, feathered dark brows, soft rounded nose, full lips in a matte nude, hair fully covered by a softly draped beige chiffon shayla' },
  { key: 'striking', label: 'Striking features', ar: 'ملامح حادة', text: 'angular face with sharp cheekbones and a strong jaw, medium-deep olive skin, deep-set dark eyes with smoky makeup, high-arched black brows, slightly curved prominent nose, full defined lips, sleek black hair pulled into a low bun' },
  { key: 'girl_next_door', label: 'Girl next door', ar: 'بنت عادية حلوة', text: 'round friendly face with dimples, light-medium warm skin with a few freckles on the nose, bright dark-brown eyes, natural brows, small nose, soft pink lips, shoulder-length wavy dark hair, almost no makeup' },
];

export const BODIES = [
  { key: 'petite', label: 'Petite and slim', ar: 'قصيرة ونحيفة', text: 'petite, about 155 cm, slim frame, narrow shoulders, small waist' },
  { key: 'slim_tall', label: 'Tall and slim', ar: 'طويلة ونحيفة', text: 'tall, about 172 cm, slim model-like frame, long legs, narrow waist' },
  { key: 'athletic', label: 'Athletic', ar: 'رياضية', text: 'average height, toned athletic build, defined shoulders and arms, firm legs' },
  { key: 'average', label: 'Average', ar: 'متوسطة', text: 'average height, about 163 cm, average natural build' },
  { key: 'curvy', label: 'Curvy (hourglass)', ar: 'ممتلئة القوام', text: 'average height, curvy hourglass figure, full bust and hips, defined waist' },
  { key: 'full', label: 'Full-figured', ar: 'مليانة', text: 'full-figured, soft rounded body, full arms and thighs' },
];

export const lookByKey = (k) => LOOKS.find((l) => l.key === k) || null;
export const bodyByKey = (k) => BODIES.find((b) => b.key === k) || null;
// Option label shown in pickers and accepted back as an answer.
export const optionLabel = (o) => `${o.label} · ${o.ar}`;
