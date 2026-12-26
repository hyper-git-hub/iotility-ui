import { IconName } from '../../shared/ui/icons';
import { VerticalId } from '../../shared/verticals/vertical.model';
import { FacilityKind } from '../../pages/assets/workspace/at.model';

export interface VerticalNavItem {
  readonly label: string;
  /** Workspace route (absolute, without the /twinscape prefix); `{site}` is the open building or facility. */
  readonly route: string;
  /** Live count shown beside the label: open building alerts, or open asset-tracking alerts. */
  readonly badge?: 'alerts' | 'asset-alerts';
  /** Shown only while a facility of this kind is selected (clinical vs client modules). */
  readonly facility?: FacilityKind;
  readonly icon: IconName;
  /** Match the route exactly (the summary would otherwise stay active on every page of the building). */
  readonly exact?: boolean;
}

export interface VerticalNavSection {
  readonly title: string;
  readonly items: readonly VerticalNavItem[];
}

/**
 * The inner sidebar a vertical opens into: the mock gives every vertical its own nav scoped to its
 * workspace, so the shell's Home/Verticals rail is only shown on the Twinscape home page.
 */
export interface VerticalNav {
  /** Second brand line, e.g. "Buildings Portfolio". */
  readonly subtitle: string;
  readonly sections: readonly VerticalNavSection[];
  /** Extra footer row above the back action that returns to the vertical's portfolio. */
  readonly switcherLabel?: string;
  /** Where that row goes (`/vertical/buildings`); the Twinscape chooser when absent. */
  readonly switcherRoute?: string;
  /** Building mark shown beside the chooser label. */
  readonly switcherIcon?: IconName;
  /** Footer back label, which also picks the target: IoTility leaves the remote, Twinscape goes home. */
  readonly backLabel: 'Back to IoTility' | 'Back to Twinscape';
  /** Back arrow for the footer's exit row. */
  readonly backIcon: IconName;
}

/**
 * Asset Tracker modules kept out of the menu by the finalised module list (Dec 2026). Their routes and
 * pages still work and other pages may still link to them; move an item back into a section above to
 * restore it.
 */
export const PARKED_ASSET_NAV: readonly VerticalNavItem[] = [
  { label: 'Custody', route: '/vertical/assets/{site}/custody', icon: 'user' },
  { label: 'Zone Compliance', route: '/vertical/assets/{site}/compliance', icon: 'warning' },
  { label: 'People & Staff', route: '/vertical/assets/{site}/people', icon: 'occupancy' },
  { label: 'Maintenance', route: '/vertical/assets/{site}/maintenance', icon: 'wrench' },
  { label: 'Disposals', route: '/vertical/assets/{site}/disposals', icon: 'trash' },
  { label: 'Infrastructure', route: '/vertical/assets/{site}/infrastructure', icon: 'sensor' },
  { label: 'Settings', route: '/vertical/assets/{site}/settings', icon: 'settings' },
];

export const VERTICAL_NAV: Record<VerticalId, VerticalNav> = {
  buildings: {
    subtitle: 'Smart Buildings',
    switcherLabel: 'All Buildings',
    switcherRoute: '/vertical/buildings',
    switcherIcon: 'verticals',
    backLabel: 'Back to IoTility',
    backIcon: 'chevronLeft',
    sections: [
      {
        title: 'Monitor',
        items: [
          { label: 'Building Summary', route: '/vertical/buildings/{site}', icon: 'home', exact: true },
          { label: 'Live Overview', route: '/vertical/buildings/{site}/overview', icon: 'grid' },
          { label: 'Building Map', route: '/vertical/buildings/{site}/map', icon: 'floorPlan' },
          { label: 'Floor Plan Editor', route: '/vertical/buildings/{site}/floor-plan', icon: 'planEdit' },
          { label: 'Occupancy', route: '/vertical/buildings/{site}/occupancy', icon: 'occupancy' },
          { label: 'Live Cameras', route: '/vertical/buildings/{site}/cameras', icon: 'camera' },
        ],
      },
      {
        title: 'Operate',
        items: [
          { label: 'Devices & Groups', route: '/vertical/buildings/{site}/devices', icon: 'chip' },
          { label: 'Automations', route: '/vertical/buildings/{site}/automations', icon: 'automation' },
          { label: 'Alerts & Events', route: '/vertical/buildings/{site}/alerts', icon: 'bell', badge: 'alerts' },
        ],
      },
      {
        title: 'Insights',
        items: [{ label: 'Utilities & Reports', route: '/vertical/buildings/{site}/utilities', icon: 'bolt' }],
      },
      {
        title: 'Property',
        items: [{ label: 'Tenants & Leases', route: '/vertical/buildings/{site}/tenants', icon: 'people' }],
      },
      {
        title: 'Admin',
        items: [{ label: 'Users & Settings', route: '/vertical/buildings/{site}/settings', icon: 'settings' }],
      },
    ],
  },
  cities: {
    subtitle: 'Cities & Towns',
    backLabel: 'Back to Twinscape',
    backIcon: 'chevronLeft',
    sections: [],
  },
  assets: {
    subtitle: 'Indoor Asset Tracker',
    switcherLabel: 'All Facilities',
    switcherRoute: '/vertical/assets',
    switcherIcon: 'verticals',
    backLabel: 'Back to IoTility',
    backIcon: 'chevronLeft',
    sections: [
      {
        title: 'Monitor',
        items: [
          { label: 'Dashboard', route: '/vertical/assets/{site}/dashboard', icon: 'meter' },
          { label: 'Playback', route: '/vertical/assets/{site}/playback', icon: 'history' },
          { label: 'Facility Overview', route: '/vertical/assets/{site}', icon: 'home', exact: true },
          { label: 'Live Overview', route: '/vertical/assets/{site}/overview', icon: 'grid' },
          { label: 'Live Map', route: '/vertical/assets/{site}/map', icon: 'floorPlan' },
        ],
      },
      {
        title: 'Operate',
        items: [
          { label: 'Assets', route: '/vertical/assets/{site}/registry', icon: 'cube' },
          { label: 'Alerts & Events', route: '/vertical/assets/{site}/alerts', icon: 'bell', badge: 'asset-alerts' },
          { label: 'Safety Zones', route: '/vertical/assets/{site}/zones', icon: 'shield' },
        ],
      },
      {
        title: 'Insights',
        items: [{ label: 'Reports', route: '/vertical/assets/{site}/reports', icon: 'trendUp' }],
      },
    ],
  },
};

/** Unknown or not-yet-declared verticals still get a usable brand block and a way back. */
export function navFor(verticalId: string | null | undefined): VerticalNav {
  const known = verticalId as VerticalId;
  return (
    VERTICAL_NAV[known] ?? {
      subtitle: 'Twinscape',
      backLabel: 'Back to Twinscape',
      backIcon: 'chevronLeft',
      sections: [],
    }
  );
}
