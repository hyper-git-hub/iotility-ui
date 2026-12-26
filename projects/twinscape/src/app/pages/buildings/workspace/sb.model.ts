/**
 * Smart-building domain model for the TwinScape Buildings workspace. Shapes follow the design
 * document (building → floor → room hierarchy, devices, groups, rules, alerts) so the dummy data can
 * be swapped for API responses without touching the pages.
 */

export type PeriodId = 'today' | '7d' | '30d' | '12m';
export type Role = 'admin' | 'operator' | 'viewer';
export type MapLayer = 'occupancy' | 'lighting' | 'air';
export type Utility = 'electricity' | 'water' | 'gas';

export interface Floor {
  readonly id: string;
  readonly buildingSlug: string;
  /** "Level 12", "Ground". */
  readonly label: string;
  /** "L12", "G". */
  readonly short: string;
  readonly level: number;
}

export type HomeRoomKind =
  | 'living'
  | 'dining'
  | 'kitchen'
  | 'bedroom'
  | 'bathroom'
  | 'wardrobe'
  | 'laundry'
  | 'storage'
  | 'balcony'
  | 'garage';

/** Parts of a campus's grounds plan: its boundary, building footprints, gates and outdoor areas. */
export const GROUNDS_KINDS = ['site', 'building', 'gate', 'road', 'path', 'plaza', 'lawn', 'water', 'trees', 'parking', 'sports'] as const;
export type GroundsKind = (typeof GROUNDS_KINDS)[number];
export const isGroundsKind = (kind: RoomKind): kind is GroundsKind => (GROUNDS_KINDS as readonly RoomKind[]).includes(kind);

export type RoomKind =
  | HomeRoomKind
  | GroundsKind
  | 'office'
  | 'meeting'
  | 'open-plan'
  | 'lobby'
  | 'pantry'
  | 'restroom'
  | 'server'
  | 'core'
  | 'focus'
  | 'boardroom'
  | 'corridor';

/** Room outline in floor-plan units (the plan is drawn in a 1000 × 560 box). */
export interface RoomShape {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type RoomCorner = 'nw' | 'ne' | 'sw' | 'se';

/** Where a room's people count comes from. */
export type CountSource = 'camera' | 'sensor' | 'none';
/** A count is live, late (past the freshness threshold) or missing entirely. */
export type CountStatus = 'live' | 'stale' | 'unavailable';

export interface Room {
  readonly id: string;
  readonly buildingSlug: string;
  readonly floorId: string;
  readonly name: string;
  readonly kind: RoomKind;
  readonly shape: RoomShape;
  /** Corner points from the shape's top left, unless the room is a plain rectangle. `bend` curves the wall to the next corner. */
  readonly corners?: readonly { readonly x: number; readonly y: number; readonly bend?: number }[];
  readonly capacity: number;
  readonly source: CountSource;
  /** Site-approved for lighting automation. */
  readonly automation: boolean;
  readonly people: number | null;
  readonly countStatus: CountStatus;
  readonly countUpdatedAt: number;
  readonly temperature: number;
  readonly humidity: number;
  /** CO₂ in ppm; the air-quality layer is driven by it. */
  readonly co2: number;
  /** When a valid count fell to zero; drives the vacancy timer. */
  readonly vacantSince: number | null;
}

export type DeviceType =
  | 'electricity-meter'
  | 'water-meter'
  | 'gas-meter'
  | 'switch'
  | 'light'
  | 'socket'
  | 'thermostat'
  | 'occupancy-camera'
  | 'occupancy-sensor'
  | 'fire-detector'
  | 'air-quality';

export type Connectivity = 'online' | 'offline';
export type DeviceControl = 'toggle' | 'dimmer' | 'setpoint' | null;

export interface DeviceState {
  readonly on?: boolean;
  /** Dimmer level 0–100. */
  readonly level?: number;
  /** Hex colour; only colour-changing lights have one. */
  readonly color?: string;
  readonly setpoint?: number;
  readonly temperature?: number;
  /** Meter / sensor reading for the latest interval. */
  readonly reading?: number;
  readonly unit?: string;
  readonly alarm?: boolean;
}

export interface Device {
  readonly id: string;
  readonly name: string;
  readonly type: DeviceType;
  readonly vendor: string;
  readonly buildingSlug: string;
  readonly floorId: string;
  readonly roomId: string | null;
  /** Where it hangs, in floor-plan units; the map finds a place when there is none. */
  readonly position?: { readonly x: number; readonly y: number };
  readonly groupIds: readonly string[];
  readonly connectivity: Connectivity;
  readonly state: DeviceState;
  readonly updatedAt: number;
  readonly control: DeviceControl;
}

export interface DeviceGroup {
  readonly id: string;
  readonly name: string;
  readonly buildingSlug: string;
  readonly description: string;
  readonly deviceIds: readonly string[];
  /** Site has approved this group for lighting automation. */
  readonly automationApproved: boolean;
}

/** Per-device result of a command, as the design document's acceptance check asks. */
export type CommandOutcome = 'pending' | 'confirmed' | 'failed' | 'unconfirmed';

export interface CommandTarget {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly location: string;
  readonly outcome: CommandOutcome;
  readonly detail?: string;
}

export interface CommandRun {
  readonly id: string;
  readonly label: string;
  readonly startedAt: number;
  readonly targets: readonly CommandTarget[];
}

export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low';
export type AlertCategory = 'fire' | 'air' | 'leak' | 'utility' | 'outage' | 'occupancy';
export type AlertStatus = 'active' | 'acknowledged' | 'resolved';

export interface AlertEvent {
  readonly at: number;
  readonly actor: string;
  readonly action: string;
  readonly note?: string;
}

export interface Alert {
  readonly id: string;
  readonly severity: AlertSeverity;
  readonly category: AlertCategory;
  readonly title: string;
  readonly detail: string;
  readonly buildingSlug: string;
  readonly floorId: string;
  readonly roomId: string | null;
  readonly deviceId: string | null;
  /** Device or integration that raised it. */
  readonly source: string;
  readonly createdAt: number;
  readonly owner: string | null;
  readonly status: AlertStatus;
  readonly history: readonly AlertEvent[];
}

export type RuleTrigger =
  | { readonly kind: 'schedule'; readonly time: string; readonly days: readonly number[] }
  | { readonly kind: 'occupancy'; readonly event: 'arrival' | 'vacancy'; readonly delaySec: number };

export type RuleActionKind = 'lights-off' | 'lights-on' | 'setpoint';

export interface RuleAction {
  readonly kind: RuleActionKind;
  readonly value?: number;
}

export type RuleTargetKind = 'room' | 'floor' | 'device' | 'group';

export interface RuleTarget {
  readonly kind: RuleTargetKind;
  readonly id: string;
  readonly label: string;
}

export type RunOutcome = 'success' | 'partial' | 'skipped' | 'failed';

export interface RuleRun {
  readonly id: string;
  readonly ruleId: string;
  readonly at: number;
  readonly outcome: RunOutcome;
  readonly summary: string;
}

export interface Rule {
  readonly id: string;
  readonly name: string;
  readonly buildingSlug: string;
  readonly enabled: boolean;
  readonly trigger: RuleTrigger;
  readonly conditions: readonly string[];
  readonly action: RuleAction;
  readonly target: RuleTarget;
  readonly createdBy: string;
  readonly updatedAt: number;
}

export interface ManualOverride {
  readonly id: string;
  readonly buildingSlug: string;
  readonly targetLabel: string;
  readonly roomId: string | null;
  readonly state: 'on' | 'off';
  readonly setBy: string;
  readonly setAt: number;
  readonly expiresAt: number;
}

export type AuditCategory = 'command' | 'rule' | 'alert' | 'permission' | 'settings' | 'tenancy';

export interface AuditEntry {
  readonly id: string;
  readonly at: number;
  readonly actor: string;
  readonly role: Role;
  readonly category: AuditCategory;
  readonly action: string;
  readonly target: string;
  readonly outcome?: string;
}

export interface PortalUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: Role;
  /** Building slugs (or "all"). */
  readonly locations: readonly string[];
  readonly lastActive: number | null;
  readonly status: 'active' | 'invited';
}

export interface NotificationPrefs {
  readonly email: boolean;
  readonly sms: boolean;
  readonly push: boolean;
  readonly minSeverity: AlertSeverity;
  readonly quietHours: boolean;
  readonly quietFrom: string;
  readonly quietTo: string;
  readonly digest: 'off' | 'daily' | 'weekly';
}

export interface AlertThreshold {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly value: number;
  readonly severity: AlertSeverity;
  readonly channels: readonly ('email' | 'sms' | 'push')[];
  readonly recipients: readonly string[];
}

/** A utility series point; `null` marks a gap in the meter readings. */
export interface UsagePoint {
  readonly label: string;
  readonly value: number | null;
}
