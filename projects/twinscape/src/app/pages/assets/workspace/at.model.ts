import { LocationParent } from '../../../shared/locations/site-groups';
/**
 * Indoor Asset Tracker domain. One tracking engine serves every facility; the facility's kind
 * (hospital, warehouse) only switches on the modules that industry needs (patients, clients).
 * Coordinates are metres on the floor sheet, y pointing down.
 */

export type FacilityKind = 'hospital' | 'warehouse';
export type AtRole = 'admin' | 'manager' | 'viewer';

/** How a tag is read: decides accuracy and whether it reports a live position or only chokepoints. */
export type TrackingTech = 'uwb' | 'ble' | 'rfid' | 'barcode';

/** Derived from the last read against the facility's thresholds. */
export type Connectivity = 'online' | 'uncertain' | 'missing';

export type Lifecycle = 'available' | 'in_use' | 'maintenance' | 'pending_disposal' | 'retired';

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
  | 'yard';

export interface Zone {
  readonly id: string;
  readonly floorId: string;
  readonly name: string;
  readonly kind: ZoneKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Warehouse storage leased to one client: other clients' stock found here is a breach. */
  readonly clientId?: string;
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

/** Who holds an asset that has been checked out, and until when. */
export interface Custody {
  readonly holder: string;
  readonly holderRole: string;
  readonly department: string;
  readonly issuedBy: string;
  readonly issuedAt: number;
  readonly dueAt: number;
  readonly note?: string;
}

/** The location a warehouse management system has on record, compared with where the tag is seen. */
export interface WmsRecord {
  readonly code: string;
  readonly zoneId: string;
  readonly syncedAt: number;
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
  /** Department (hospital) or client (warehouse) the asset belongs to. */
  readonly owner: string;
  readonly clientId?: string;
  readonly floorId: string;
  readonly zoneId: string;
  readonly homeZoneId: string;
  readonly x: number;
  readonly y: number;
  readonly lastSeenAt: number;
  /** Null for passive tags (RFID, barcode). */
  readonly battery: number | null;
  readonly lifecycle: Lifecycle;
  readonly critical: boolean;
  readonly purchasedAt: number;
  readonly cost: number;
  readonly warrantyUntil: number;
  readonly serviceEveryDays: number | null;
  readonly lastServiceAt: number | null;
  readonly custody?: Custody;
  readonly wms?: WmsRecord;
}

export interface Movement {
  readonly id: string;
  readonly assetId: string;
  readonly at: number;
  readonly fromZoneId: string;
  readonly toZoneId: string;
}

export type AuditAction = 'created' | 'edited' | 'checked-out' | 'checked-in' | 'maintenance' | 'serviced' | 'disposal' | 'retired' | 'moved';

export interface AuditEntry {
  readonly id: string;
  readonly assetId: string;
  readonly at: number;
  readonly actor: string;
  readonly action: AuditAction;
  readonly detail: string;
}

export type WorkOrderKind = 'preventive' | 'corrective' | 'calibration';
export type WorkOrderStatus = 'scheduled' | 'in-progress' | 'done' | 'cancelled';

export interface WorkOrder {
  readonly id: string;
  readonly assetId: string;
  readonly kind: WorkOrderKind;
  readonly title: string;
  readonly status: WorkOrderStatus;
  readonly dueAt: number;
  readonly assignee: string;
  readonly createdAt: number;
  readonly completedAt?: number;
  readonly cost?: number;
  readonly note?: string;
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

/** A tagged person (hospital): patients at risk of wandering and staff with duress badges. */
export interface Person {
  readonly id: string;
  readonly facilityId: string;
  readonly name: string;
  readonly role: PersonRole;
  readonly detail: string;
  readonly tagId: string;
  readonly floorId: string;
  readonly zoneId: string;
  readonly x: number;
  readonly y: number;
  readonly lastSeenAt: number;
  readonly battery: number;
  /** Patients only: the zones they must stay in. */
  readonly allowedZoneIds?: readonly string[];
  readonly contact?: string;
}

export type SafetyRule = 'keep-in' | 'keep-out';

/** A geofence: assets or people that cross it raise an alert. */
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
}

export interface Client {
  readonly id: string;
  readonly facilityId: string;
  readonly name: string;
  readonly industry: string;
  readonly contact: string;
  readonly email: string;
  readonly zoneIds: readonly string[];
  readonly contractStart: number;
  readonly contractEnd: number;
  readonly color: string;
}

export type AlertKind =
  | 'geofence'
  | 'wander'
  | 'missing'
  | 'battery'
  | 'overdue'
  | 'service'
  | 'warranty'
  | 'wms'
  | 'reader'
  | 'contract';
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
  readonly status: AlertStatus;
  readonly handledBy?: string;
  readonly note?: string;
}

export interface AlertDecision {
  readonly status: Exclude<AlertStatus, 'open'>;
  readonly by: string;
  readonly at: number;
  readonly note?: string;
  /** Snoozed until this time; the alert stays acknowledged and returns to open afterwards. */
  readonly until?: number;
}

/** Facility rules behind the alerts; edited in Settings. */
export interface Thresholds {
  readonly uncertainAfterMin: number;
  readonly missingAfterMin: number;
  readonly batteryLowPct: number;
  readonly serviceDueDays: number;
  readonly warrantyDays: number;
  readonly contractDays: number;
}
