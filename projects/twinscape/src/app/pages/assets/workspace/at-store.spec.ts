import { TestBed } from '@angular/core/testing';
import { AssetStore, DEFAULT_THRESHOLDS } from './at-store';
import { TECH } from './at.format';

describe('AssetStore', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('tracks with BLE and RFID only, and reports Online or Offline', () => {
    const store = TestBed.inject(AssetStore);
    expect(Object.keys(TECH).sort()).toEqual(['ble', 'rfid']);
    for (const asset of store.assets()) {
      expect(['ble', 'rfid']).toContain(asset.tech);
      expect(['active', 'pending_disposal', 'retired']).toContain(asset.lifecycle);
      expect(['online', 'offline']).toContain(store.connectivity(asset));
    }
    for (const reader of store.readers()) expect(['ble', 'rfid']).toContain(reader.tech);
  });

  it('keeps settings saved by an earlier version: "missing after" becomes "offline after"', () => {
    localStorage.setItem('twinscape:value:at-thresholds', JSON.stringify({ v: 1, value: { uncertainAfterMin: 15, missingAfterMin: 90, batteryLowPct: 20, warrantyDays: 45 } }));
    const store = TestBed.inject(AssetStore);
    expect(store.thresholds().offlineAfterMin).toBe(90);
    expect(store.thresholds().warrantyDays).toBe(45);
    expect(store.thresholds().readerOfflineAfterMin).toBe(DEFAULT_THRESHOLDS.readerOfflineAfterMin);
    expect(Object.values(store.thresholds().alerts).every(Boolean)).toBeTrue();
  });

  it('falls back to the defaults when saved settings are corrupt', () => {
    localStorage.setItem('twinscape:value:at-thresholds', '{not json');
    const store = TestBed.inject(AssetStore);
    expect(store.thresholds()).toEqual(DEFAULT_THRESHOLDS);
  });

  it('raises no alerts of a kind that is switched off', () => {
    const store = TestBed.inject(AssetStore);
    expect(store.alerts().some((alert) => alert.kind === 'offline')).toBeTrue();
    store.thresholds.set({ ...store.thresholds(), alerts: { ...store.thresholds().alerts, offline: false } });
    expect(store.alerts().some((alert) => alert.kind === 'offline')).toBeFalse();
  });

  it('fires an exit rule when something leaves its zones, and an enter rule when it arrives', () => {
    const store = TestBed.inject(AssetStore);
    const asset = store.activeAssets().find((item) => item.category === 'forklift')!;
    store.saveSafetyZone({ name: 'Stay home', rule: 'exit', appliesTo: 'assets', zoneIds: [asset.zoneId], categories: [], active: true });
    expect(store.breaches(asset).some((rule) => rule.name === 'Stay home')).toBeFalse();
    store.saveSafetyZone({ name: 'Not here', rule: 'enter', appliesTo: 'assets', zoneIds: [asset.zoneId], categories: [], active: true });
    expect(store.breaches(asset).some((rule) => rule.name === 'Not here')).toBeTrue();
  });
});
