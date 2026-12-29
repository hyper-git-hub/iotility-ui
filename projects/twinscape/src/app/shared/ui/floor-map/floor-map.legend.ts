import { floorDeviceType } from './floor-map.devices';
import { FloorDeviceState, FloorMapPalette } from './floor-map.model';
import { FLOOR_DEVICE_STATES } from './floor-map.status';

/** One key in a map's legend; each is drawn with the map's own pin, so the two always match. */
export type FloorLegendEntry =
  | { readonly kind: 'state'; readonly state: FloorDeviceState; readonly label: string }
  | { readonly kind: 'type'; readonly type: string; readonly label: string }
  | { readonly kind: 'ghost'; readonly label: string }
  | { readonly kind: 'halo'; readonly label: string }
  | { readonly kind: 'zone'; readonly zone: 'alert' | 'restricted'; readonly label: string };

export interface FloorLegendOptions {
  readonly palette: FloorMapPalette;
  /** Device types to show (type palette). */
  readonly types?: readonly string[];
  /** States to show (status palette), quietest first by default. */
  readonly states?: readonly FloorDeviceState[];
  /** Wording for states on this page, e.g. "Not seen 2 h+". */
  readonly labels?: Partial<Record<FloorDeviceState, string>>;
  /** Label for gate-read tags, or false to leave them out. */
  readonly ghost?: string | false;
  /** Label for accuracy halos, or false to leave them out. */
  readonly halo?: string | false;
  readonly zones?: readonly ('alert' | 'restricted')[];
}

const ZONE_LABEL = { alert: 'Zone needs attention', restricted: 'Restricted zone' } as const;

/** The legend for a map drawn with these options. */
export function floorMapLegend(options: FloorLegendOptions): FloorLegendEntry[] {
  const entries: FloorLegendEntry[] =
    options.palette === 'status'
      ? (options.states ?? (['normal', 'idle', 'stale', 'offline', 'alarm'] as const)).map((state) => ({
          kind: 'state' as const,
          state,
          label: options.labels?.[state] ?? FLOOR_DEVICE_STATES[state].label,
        }))
      : (options.types ?? []).map((type) => ({ kind: 'type' as const, type, label: floorDeviceType(type).label }));
  if (options.ghost) entries.push({ kind: 'ghost', label: options.ghost });
  if (options.halo) entries.push({ kind: 'halo', label: options.halo });
  for (const zone of options.zones ?? []) entries.push({ kind: 'zone', zone, label: ZONE_LABEL[zone] });
  return entries;
}
