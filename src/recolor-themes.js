// Shared colour themes for lookup and recolouring. Resolve the same names without
// loading the renderer or preparing brightness ramps for a search. No Node APIs.
// The source formats whose effects a theme recolours: the ones that draw from a palette by rule.
export const RECOLOR_FORMATS = ['pixelforge-fx', 'pixelforge-fluid', 'pixelforge-wave', 'pixelforge-crystal'];

// Each theme is a ramp from dark to light. A stop is used at its own brightness, so the stops need no even spacing;
// below the darkest a colour fades to black and above the lightest to white.
export const RECOLOR_THEMES = {
  fire: ['#4a101c', '#8f2a2e', '#d6402b', '#ff8a2b', '#ffd34d', '#fffbe6'],
  frost: ['#14365c', '#236c9e', '#3fb0dc', '#8fe2f8', '#daf8ff'],
  water: ['#0c2452', '#153f8a', '#2166c8', '#4a9ae8', '#9accf8', '#e2f2ff'],
  lightning: ['#2a1c6e', '#3b2a8c', '#4f7cff', '#8fe9ff', '#f0fdff'],
  earth: ['#33241a', '#6b4e32', '#a37f52', '#d6b888', '#f5e9cc'],
  wind: ['#34505c', '#5f8898', '#98c0cc', '#cfe8ee', '#f4fbfc'],
  poison: ['#16301f', '#2f6b3a', '#5aa83a', '#a8e05a', '#e8ff9a'],
  nature: ['#14432f', '#2a8a4f', '#5fd37a', '#b6f5a0', '#f4ffe8'],
  holy: ['#704a0c', '#a88418', '#dcb428', '#ffe04a', '#fff3a0', '#fffde8'],
  arcane: ['#2a0c4a', '#5a1a8c', '#9a3ad0', '#d070f0', '#f0b0ff', '#fdeaff'],
  shadow: ['#0c0818', '#1e1240', '#3a2480', '#5a48c0', '#9a90e8', '#d8d4fa'],
  blood: ['#2e0812', '#5e0f1c', '#9c1626', '#d92b30', '#ff5a52', '#ffa898', '#ffe6de'],
  spirit: ['#123c40', '#2a7f86', '#4fb3b5', '#9fe3e0', '#e8fffb'],
  rose: ['#4a1030', '#8f1f52', '#d6407f', '#ff86b0', '#ffc4d8', '#fff0f5'],
  ash: ['#1c1c22', '#4a4a54', '#84848f', '#bebec8', '#f2f2f6']
};
// Other words for a theme: the colour it is, and the element under another name.
const COLOUR_NAMES = {
  orange: 'fire', blue: 'water', brown: 'earth', lime: 'poison', green: 'nature', gold: 'holy', golden: 'holy', yellow: 'holy', purple: 'arcane', violet: 'arcane',
  indigo: 'shadow', crimson: 'blood', red: 'blood', teal: 'spirit', cyan: 'spirit', pink: 'rose', grey: 'ash', gray: 'ash', silver: 'ash'
};
export const ALIASES = {
  ...COLOUR_NAMES, flame: 'fire', lava: 'fire', ember: 'fire', ice: 'frost', snow: 'frost', ocean: 'water', aqua: 'water', sea: 'water',
  electric: 'lightning', storm: 'lightning', thunder: 'lightning', sand: 'earth', mud: 'earth', dust: 'earth', rock: 'earth', air: 'wind', gust: 'wind',
  toxic: 'poison', acid: 'poison', venom: 'poison', heal: 'nature', healing: 'nature', life: 'nature', leaf: 'nature', light: 'holy', divine: 'holy', magic: 'arcane',
  dark: 'shadow', void: 'shadow', curse: 'shadow', necrotic: 'shadow', ghost: 'spirit', soul: 'spirit', charm: 'rose', love: 'rose', smoke: 'ash', stone: 'ash'
};
// The theme a lower-case word names, by its own name or another; and whether the word is a theme's or a colour's name,
// not a thing an element is made of (ice, smoke).
export const themeOf = word => (Object.hasOwn(RECOLOR_THEMES, word) ? word : Object.hasOwn(ALIASES, word) ? ALIASES[word] : undefined);
export const namesColour = word => Object.hasOwn(RECOLOR_THEMES, word) || Object.hasOwn(COLOUR_NAMES, word);
