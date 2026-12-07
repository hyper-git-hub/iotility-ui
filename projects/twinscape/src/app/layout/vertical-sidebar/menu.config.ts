import { VerticalId } from '../../shared/verticals/vertical.model';

export interface VerticalNavItem {
  readonly label: string;
  /** Count pill next to the label (the mock shows "Alarms 4"). */
  readonly badge?: string;
  /** SVG path data drawn with `currentColor`. */
  readonly icon: string;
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
  /** Extra footer row above the back action that returns to the Twinscape chooser (all verticals). */
  readonly switcherLabel?: string;
  /** Building mark shown beside the chooser label. */
  readonly switcherIcon?: string;
  /** Footer back label, which also picks the target: IoTility leaves the remote, Twinscape goes home. */
  readonly backLabel: 'Back to IoTility' | 'Back to Twinscape';
  /** Back arrow for the footer's exit row. */
  readonly backIcon: string;
}

const OVERVIEW_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z';
const FLOOR_PLAN_ICON = 'M4 4h16v16H4zM4 10h16M14 10v10';
const TENANTS_ICON =
  'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M22 19v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8';
const DOCUMENTS_ICON =
  'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6';
const DEVICES_ICON =
  'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4';
const UTILITIES_ICON = 'M13 2 4 14h7l-1 8 9-12h-7z';
const CAMERAS_ICON =
  'M4 8h3l2-2h6l2 2h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7';
const ALARMS_ICON =
  'M18 9a6 6 0 1 0-12 0c0 6-3 7-3 7h18s-3-1-3-7M10.5 20a2 2 0 0 0 3 0';
const SETTINGS_ICON =
  'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z';
/** The chooser's card panels — one large, three small: every vertical at a glance. */
const VERTICALS_ICON =
  'M4.5 3h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 3 10.5v-6A1.5 1.5 0 0 1 4.5 3zM15.5 3h4a1.5 1.5 0 0 1 1.5 1.5v2a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 14 6.5v-2A1.5 1.5 0 0 1 15.5 3zM15.5 12h4a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 14 19.5v-6A1.5 1.5 0 0 1 15.5 12zM4.5 16h4a1.5 1.5 0 0 1 1.5 1.5v2a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 3 19.5v-2A1.5 1.5 0 0 1 4.5 16z';
const CHEVRON_LEFT_ICON = 'm15 18-6-6 6-6';

export const VERTICAL_NAV: Record<VerticalId, VerticalNav> = {
  buildings: {
    subtitle: 'Buildings Portfolio',
    switcherLabel: 'All Verticals',
    switcherIcon: VERTICALS_ICON,
    backLabel: 'Back to IoTility',
    backIcon: CHEVRON_LEFT_ICON,
    sections: [
      {
        title: 'Overview',
        items: [
          { label: 'Overview', icon: OVERVIEW_ICON },
          { label: 'Floor Plan', icon: FLOOR_PLAN_ICON },
        ],
      },
      {
        title: 'Property',
        items: [
          { label: 'Tenants', icon: TENANTS_ICON },
          { label: 'Documents', icon: DOCUMENTS_ICON },
        ],
      },
      {
        title: 'Operations',
        items: [
          { label: 'Devices', icon: DEVICES_ICON },
          { label: 'Utilities', icon: UTILITIES_ICON },
          { label: 'Cameras', icon: CAMERAS_ICON },
          { label: 'Alarms', icon: ALARMS_ICON, badge: '4' },
        ],
      },
      {
        title: 'Admin',
        items: [{ label: 'Settings', icon: SETTINGS_ICON }],
      },
    ],
  },
  cities: {
    subtitle: 'Cities & Towns',
    backLabel: 'Back to Twinscape',
    backIcon: CHEVRON_LEFT_ICON,
    sections: [],
  },
  assets: {
    subtitle: 'Indoor Asset Tracker',
    switcherLabel: 'All Verticals',
    switcherIcon: VERTICALS_ICON,
    backLabel: 'Back to IoTility',
    backIcon: CHEVRON_LEFT_ICON,
    sections: [
      {
        title: 'Overview',
        items: [{ label: 'Indoor Asset Tracking', icon: OVERVIEW_ICON }],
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
      backIcon: CHEVRON_LEFT_ICON,
      sections: [],
    }
  );
}
