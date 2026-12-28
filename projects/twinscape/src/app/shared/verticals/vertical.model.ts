export type VerticalId = 'buildings' | 'cities' | 'assets';

/** A vertical opens its workspace only once it ships; the rest stay on the roadmap. */
export type VerticalStatus = 'live' | 'phase-2';

export type VerticalIcon = 'building' | 'city' | 'asset';

export interface VerticalStat {
  readonly value: string;
  readonly label: string;
}

export interface Vertical {
  readonly id: VerticalId;
  readonly name: string;
  /** Product line shown under the vertical name. */
  readonly productLine: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly features: readonly string[];
  readonly stats: readonly VerticalStat[];
  readonly status: VerticalStatus;
  /** CTA label; a phase-2 vertical shows the availability notice instead of an open action. */
  readonly cta: string;
  /** Accent colour driving the card border, icon chip, feature ticks and CTA. */
  readonly accent: string;
  readonly icon: VerticalIcon;
}

export const VERTICALS: readonly Vertical[] = [
  {
    id: 'buildings',
    name: 'Buildings',
    productLine: 'IoTility Twinscape — Buildings',
    description: 'Manage every floor, unit and device across your property portfolio',
    tags: ['Mixed-use towers', 'Hotel groups', 'Office buildings', 'Residential complexes'],
    features: [
      'Interactive floor plans with device pins',
      'Tenant & owner profiles + contracts',
      'Control lights, HVAC & access per room',
      'Electricity, water & gas metering',
      'AI-powered camera surveillance',
      'Unified alarm centre with floor plan overlays',
    ],
    stats: [
      { value: '2', label: 'Buildings loaded' },
      { value: '1,600+', label: 'Devices monitored' },
    ],
    status: 'live',
    cta: 'Open Buildings',
    accent: '#22d3ee',
    icon: 'building',
  },
  {
    id: 'cities',
    name: 'Cities & Towns',
    productLine: 'IoTility Twinscape — Cities',
    description: 'Live 3D digital twin for smart cities, councils and government',
    tags: ['Smart city command centres', 'Municipal councils', 'Government projects', 'New city developments'],
    features: [
      'ArcGIS-powered 3D city map',
      'Live IoT sensor layers (AQI, traffic, noise)',
      'People density heatmaps with time slider',
      'CCTV & UAV feed overlay on 3D map',
      'Multi-agency data source integration',
      'Command & Control presentation mode',
    ],
    stats: [
      { value: 'Islamabad', label: 'Demo city' },
      { value: '350 km²', label: 'Coverage' },
    ],
    status: 'phase-2',
    cta: 'Available in Phase 2',
    accent: '#8b5cf6',
    icon: 'city',
  },
  {
    id: 'assets',
    name: 'Indoor Asset Tracker',
    productLine: 'IoTility Twinscape — Assets',
    description: 'Track, manage and lifecycle every asset across your facilities',
    // Warehouse-only for now; restore with the hospital module: 'Hospitals', 'Banks', 'Schools & universities', 'Hotels & hospitality'.
    tags: ['Warehouses', 'Pallets', 'Forklifts', 'Zone-compliance tracking'],
    features: [
      'Asset registry linked to floor plan',
      'GPS, BLE beacon & barcode scan tracking',
      'Movement history per asset',
      'Full lifecycle: purchase → maintenance → disposal',
      'Bulk import & QR label printing',
      'Maintenance schedules & warranty alerts',
    ],
    stats: [
      { value: '3', label: 'Tracking methods' },
      { value: 'Unlimited', label: 'Asset types' },
    ],
    status: 'live',
    cta: 'Open Indoor Asset Tracker',
    accent: '#22c55e',
    icon: 'asset',
  },
];

/** The availability rule: only live verticals can be opened from the chooser. */
export function canOpenVertical(vertical: Vertical): boolean {
  return vertical.status === 'live';
}

export function verticalById(id: string | null | undefined): Vertical | undefined {
  return VERTICALS.find((vertical) => vertical.id === id);
}
