import { LocationParent } from '../../../shared/locations/site-groups';
import { FloorMapOpening } from '../../../shared/ui/floor-map/floor-map.model';
/**
 * Indoor Asset Tracker domain. One tracking engine serves every facility; the facility's kind
 * (hospital, warehouse…) only switches on what that industry needs, such as patients with safe areas.
 * Coordinates are metres on the floor sheet, y pointing down.
 */

export type FacilityKind = 'hospital' | 'warehouse';
export type AtRole = 'admin' | 'manager' | 'viewer';

/**
 * How a tag is read. BLE beacons report continuously and are located to the zone; passive RFID tags
 * are read when they pass a gate. These are the only two technologies the tracker supports.
 */
export type TrackingTech = 'ble' | 'rfid';

/** Online while the tag keeps reporting within the facility's threshold, offline after it. */
export type Connectivity = 'online' | 'offline';

/** Active assets are tracked; the disposal workflow takes them out of service. */
export type Lifecycle = 'active' | 'pending_disposal' | 'retired';

export interface Facility {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly kind: FacilityKind;
  readonly address: string;
  readonly timeZone: string;
  readonly zoneLabel: string;
  readonly currency: string;
  /** The site it stands on when that holds other facilities too, e.g. a hospital compound. */
  readonly site?: LocationParent;
}

export interface AtFloor {
  readonly id: string;
  readonly facilityId: string;
  readonly label: string;
  readonly level: number;
  readonly width: number;
  readonly height: number;
  /** Surveyed doors, dock bays and windows, in metres; left out, the map works them out from the zones. */
  readonly openings?: readonly FloorMapOpening[];
}

export type ZoneKind =
  | 'ward'
  | 'icu'
  | 'theatre'
  | 'emergency'
  | 'imaging'
  | 'pharmacy'
  | 'store'
  | 'workshop'
  | 'reception'
  | 'corridor'
  | 'receiving'
  | 'storage'
  | 'picking'
  | 'packing'
  | 'shipping'
  | 'yard'
  | 'quality'
  | 'office'
  | 'breakroom'
  | 'server';

export interface Zone {
  readonly id: string;
  readonly floorId: string;
  readonly name: string;
  readonly kind: ZoneKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Reader {
  readonly id: string;
  readonly floorId: string;
  readonly zoneId: string;
  readonly name: string;
  readonly tech: TrackingTech;
  readonly x: number;
  readonly y: number;
  readonly online: boolean;
  readonly lastHeartbeatAt: number;
}

export interface Asset {
  readonly id: string;
  readonly facilityId: string;
  readonly name: string;
  readonly category: string;
  readonly tagId: string;
  readonly tech: TrackingTech;
  readonly serial: string;
  readonly model: string;
  readonly manufacturer: string;
  /** Department (hospital) or team (warehouse) the asset belongs to. */
  readonly owner: string;
  readonly floorId: string;
  readonly zoneId: string;
  readonly homeZoneId: string;
  readonly x: number;
  readonly y: number;
  readonly lastSeenAt: number;
  readonly lifecycle: Lifecycle;
  readonly critical: boolean;
  readonly purchasedAt: number;
  readonly cost: number;
  readonly warrantyUntil: number;
  /**
   * Moving or stationary, from the tag's motion sensor: reported continuously by tags on vehicles
   * (forklifts and other vehicles). Left out, the store derives it from zone moves (see `AssetStore.motion`). Indoor
   * tracking shows where things are and whether they move; ignition and other telematics belong to
   * FleetPoint.
   */
  readonly motion?: AssetMotion;
}

export type MotionState = 'moving' | 'stationary';

export interface AssetMotion {
  readonly state: MotionState;
  /** When it started moving or came to rest; null when that isn't known. */
  readonly since: number | null;
}

export interface Movement {
  readonly id: string;
  readonly assetId: string;
  readonly at: number;
  readonly fromZoneId: string;
  readonly toZoneId: string;
}

export type AuditAction = 'created' | 'edited' | 'disposal' | 'retired' | 'moved';

export interface AuditEntry {
  readonly id: string;
  readonly assetId: string;
  readonly at: number;
  readonly actor: string;
  readonly action: AuditAction;
  readonly detail: string;
}

export type DisposalMethod = 'recycle' | 'sell' | 'donate' | 'scrap' | 'return';
export type DisposalStatus = 'requested' | 'approved' | 'rejected' | 'completed';

export interface Disposal {
  readonly id: string;
  readonly assetId: string;
  readonly reason: string;
  readonly method: DisposalMethod;
  readonly requestedBy: string;
  readonly requestedAt: number;
  readonly status: DisposalStatus;
  readonly decidedBy?: string;
  readonly decidedAt?: number;
  readonly completedAt?: number;
  readonly recovered?: number;
}

export type PersonRole = 'patient' | 'staff';

/** A tagged person: patients or visitors on BLE wristbands, and staff on passive RFID badges. */
export interface Person {
  readonly id: string;
  readonly facilityId: string;
  readonly name: string;
  readonly role: PersonRole;
  readonly detail: string;
  readonly tagId: string;
  /** Wristbands are live BLE beacons; staff badges are passive RFID, read only when they pass a doorway reader. */
  readonly tech: TrackingTech;
  /** The reader that last read a badge; live wristbands have none. */
  readonly readerId?: string;
  /** Staff only: the zones their work takes them between. */
  readonly rounds?: readonly string[];
  readonly floorId: string;
  readonly zoneId: string;
  readonly x: number;
  readonly y: number;
  readonly lastSeenAt: number;
  /** Patients only: the zones they must stay in. */
  readonly allowedZoneIds?: readonly string[];
  readonly contact?: string;
}

/** One stay of a person in a zone, opened by the reader that saw them come in. */
export interface PersonVisit {
  readonly id: string;
  readonly personId: string;
  readonly zoneId: string;
  readonly readerId?: string;
  readonly enteredAt: number;
  readonly leftAt?: number;
}

/** When a rule fires: as something enters its zones, or as it leaves them. */
export type SafetyRule = 'enter' | 'exit';

/** A geofence: assets or people that enter (or leave) its zones raise an alert. */
export interface SafetyZone {
  readonly id: string;
  readonly facilityId: string;
  readonly name: string;
  readonly rule: SafetyRule;
  readonly zoneIds: readonly string[];
  /** Asset categories it applies to; empty means every asset. Ignored for people. */
  readonly categories: readonly string[];
  readonly appliesTo: 'assets' | 'people';
  readonly active: boolean;
  /** Who hears about a breach, and how. Left out, it shows on the Alerts page only. */
  readonly notify?: SafetyNotify;
}

export type NotifyChannel = 'app' | 'email';

export interface SafetyNotify {
  readonly recipients: readonly string[];
  readonly channels: readonly NotifyChannel[];
}

export type AlertKind = 'geofence' | 'proximity' | 'wander' | 'offline' | 'warranty' | 'reader';
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low';
export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

/** Raised by a rule while its condition holds; the operator's acknowledge or resolve is kept apart. */
export interface AtAlert {
  /** Stable per rule and subject, so the same condition never raises two alerts. */
  readonly id: string;
  readonly kind: AlertKind;
  readonly severity: AlertSeverity;
  readonly title: string;
  readonly detail: string;
  readonly createdAt: number;
  readonly assetId?: string;
  readonly personId?: string;
  readonly zoneId?: string;
  /** The safety rule behind a geofence alert. */
  readonly ruleId?: string;
  readonly status: AlertStatus;
  readonly handledBy?: string;
  readonly note?: string;
  /** Who is dealing with it; kept for this occurrence only, like a decision. */
  readonly assignee?: string;
}

/** An alert handed to someone to deal with. */
export interface AlertAssignment {
  readonly to: string;
  readonly by: string;
  readonly at: number;
}

export interface AlertDecision {
  readonly status: Exclude<AlertStatus, 'open'>;
  readonly by: string;
  readonly at: number;
  readonly note?: string;
  /** Snoozed until this time; the alert stays acknowledged and returns to open afterwards. */
  readonly until?: number;
}

/** Facility rules behind statuses and alerts; edited in Settings. */
export interface Thresholds {
  /** A BLE tag that hasn't reported for this long is offline. */
  readonly offlineAfterMin: number;
  /** A passive RFID tag is read only at gates, so it counts as offline after this many hours without a read. */
  readonly rfidOfflineAfterHours: number;
  /** A reader without a heartbeat for this long is offline. */
  readonly readerOfflineAfterMin: number;
  /** A tag with no motion sensor counts as moving for this long after it changes zone. */
  readonly movingWindowMin: number;
  readonly warrantyDays: number;
  /** Alert kinds the facility raises; a kind left out stays silent. */
  readonly alerts: Readonly<Record<AlertKind, boolean>>;
}
