import { IconName } from '../../../shared/ui/icons';
import { Asset, AtFloor, Disposal, Facility, Person, SafetyZone, TrackingTech, WorkOrder, Zone } from './at.model';

export interface CategoryMeta {
  readonly label: string;
  readonly icon: IconName;
}

/** How many of one kind of asset a facility starts with, and where they live. */
export interface CategorySpec {
  readonly category: string;
  readonly label: string;
  readonly count: number;
  readonly zones: readonly string[];
  readonly tech: TrackingTech;
  readonly critical?: boolean;
  readonly model: string;
  readonly maker: string;
  readonly cost: number;
  readonly serviceEveryDays: number | null;
}

/** Helpers the shared seed hands a pack, so its scenario can shape the generated assets. */
export interface SeedContext {
  readonly now: number;
  readonly rand: () => number;
  find(id: string): Asset | undefined;
  patch(id: string, changes: Partial<Asset>): void;
  move(id: string, zoneId: string): void;
  pointIn(zoneId: string): { x: number; y: number };
  checkout(id: string, holder: string, role: string, department: string, hoursAgo: number, dueInHours: number, note?: string): void;
  order(assetId: string, kind: WorkOrder['kind'], title: string, status: WorkOrder['status'], dueInDays: number, assignee: string, extra?: Partial<WorkOrder>): void;
  dispose(disposal: Disposal, audit: { actor: string; action: 'disposal' | 'retired'; detail: string; at: number }): void;
  /** A person on a live UWB tag (patients); `allowed` are the zones they must stay in. */
  person(id: string, name: string, role: Person['role'], detail: string, zoneId: string, allowed?: string[], contact?: string, battery?: number): Person;
  /** Staff on a passive RFID badge, walking between `rounds`. */
  staff(id: string, name: string, detail: string, rounds: string[]): Person;
}

/** What a pack's scenario adds on top of the generated assets. */
export interface PackScenario {
  readonly people: readonly Person[];
  readonly safetyZones: readonly SafetyZone[];
}

/**
 * Everything one industry brings to the indoor tracker: its facility and plan, asset categories,
 * who gets notified, and the demo scenario. Packs are switched on in `at.seed.ts`.
 */
export interface FacilityPack {
  readonly facility: Facility;
  readonly floors: readonly AtFloor[];
  readonly zones: readonly Zone[];
  /** Prefix of the generated asset ids, e.g. `wh` gives `wh-pallet-01`. */
  readonly prefix: string;
  /** First pallet number, so two sites' pallets never share a name. */
  readonly numberBase: number;
  readonly specs: readonly CategorySpec[];
  readonly categories: Readonly<Record<string, CategoryMeta>>;
  readonly notifyRecipients: readonly string[];
  /** The team or department an asset belongs to, from the zone it starts in. */
  ownerOf(zoneId: string): string;
  readerTech(zone: Zone): TrackingTech;
  /** Readers that start offline, with how many minutes ago each was last heard. */
  readonly offlineReaders: Readonly<Record<string, number>>;
  scenario(ctx: SeedContext): PackScenario;
}
