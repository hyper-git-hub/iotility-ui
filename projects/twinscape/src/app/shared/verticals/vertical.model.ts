export type VerticalId = 'buildings' | 'cities' | 'assets';

/** A vertical opens its workspace only once it ships; the rest stay on the roadmap. */
export type VerticalStatus = 'live' | 'phase-2';

export type VerticalIcon = 'building' | 'city' | 'asset';

export interface Vertical {
  readonly id: VerticalId;
  readonly name: string;
  /** One sentence on what the vertical does. */
  readonly description: string;
  /** Who it is built for, as a phrase that follows "For". */
  readonly audience: string;
  /** Short capability names, read as one line. */
  readonly capabilities: readonly string[];
  readonly status: VerticalStatus;
  readonly icon: VerticalIcon;
}

export const VERTICALS: readonly Vertical[] = [
  {
    id: 'buildings',
    name: 'Buildings',
    description: 'Manage every floor, unit and device across your property portfolio.',
    audience: 'mixed-use towers, hotel groups, offices and residential complexes',
    capabilities: [
      'Floor plans with device pins',
      'Tenants and leases',
      'Lighting, HVAC and access control',
      'Electricity, water and gas metering',
      'AI camera surveillance',
      'Unified alarm centre',
    ],
    status: 'live',
    icon: 'building',
  },
  {
    id: 'assets',
    name: 'Indoor Asset Tracker',
    description: 'Track, manage and lifecycle every asset across your facilities.',
    // Warehouse-only for now; restore with the hospital module: 'hospitals, banks, schools, universities and hotels'.
    audience: 'warehouses: pallets, forklifts and zone-compliance tracking',
    capabilities: [
      'Registry on the floor plan',
      'GPS, BLE and barcode tracking',
      'Movement history',
      'Purchase to disposal lifecycle',
      'Bulk import and QR labels',
      'Service and warranty alerts',
    ],
    status: 'live',
    icon: 'asset',
  },
  {
    id: 'cities',
    name: 'Cities & Towns',
    description: 'A live 3D digital twin for smart cities, councils and government.',
    audience: 'smart city command centres, municipal councils and new city developments',
    capabilities: [
      'ArcGIS 3D city map',
      'AQI, traffic and noise layers',
      'Crowd density heatmaps',
      'CCTV and UAV overlays',
      'Multi-agency data sources',
      'Command and control mode',
    ],
    status: 'phase-2',
    icon: 'city',
  },
];

/** The availability rule: only live verticals can be opened from the chooser. */
export function canOpenVertical(vertical: Vertical): boolean {
  return vertical.status === 'live';
}

export function verticalById(id: string | null | undefined): Vertical | undefined {
  return VERTICALS.find((vertical) => vertical.id === id);
}
