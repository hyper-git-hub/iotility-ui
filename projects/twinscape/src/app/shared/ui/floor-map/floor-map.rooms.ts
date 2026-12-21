/** What a room is used for; picks its hover colour on the map. */
export type RoomUse = 'work' | 'meet' | 'social' | 'support' | 'care' | 'rest' | 'circulate';

const USE_BY_KIND: Readonly<Record<string, RoomUse>> = {
  office: 'work',
  'open-plan': 'work',
  workshop: 'work',
  lab: 'work',
  studio: 'work',
  meeting: 'meet',
  boardroom: 'meet',
  classroom: 'meet',
  lecture: 'meet',
  lobby: 'social',
  reception: 'social',
  pantry: 'social',
  living: 'social',
  dining: 'social',
  kitchen: 'social',
  lounge: 'social',
  balcony: 'social',
  storage: 'support',
  server: 'support',
  core: 'support',
  laundry: 'support',
  wardrobe: 'support',
  garage: 'support',
  restroom: 'care',
  bathroom: 'care',
  bedroom: 'rest',
  corridor: 'circulate',
  hall: 'circulate',
};

export function roomUse(kind: string): RoomUse {
  return USE_BY_KIND[kind] ?? 'work';
}

/** "open-plan" → "Open plan". */
export function kindLabel(kind: string): string {
  const words = kind.replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Room';
}

/** Area in m², rounded for display; null when the plan has no scale. */
export function areaLabel(area: number, unitsPerMetre: number | undefined): string | null {
  if (!unitsPerMetre) return null;
  const metres = area / (unitsPerMetre * unitsPerMetre);
  return `${metres >= 100 ? Math.round(metres) : metres.toFixed(1)} m²`;
}

/** Scale-bar lengths, in metres. */
const NICE_METRES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

/** The longest round length that fits in `target` metres (at least the shortest). */
export function niceMetres(target: number): number {
  return [...NICE_METRES].reverse().find((metres) => metres <= target) ?? NICE_METRES[0];
}
