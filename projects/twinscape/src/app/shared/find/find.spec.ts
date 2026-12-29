import { FindItem, normalizeFind, rankFind } from './find';

const item = (id: string, label: string, keywords = '', detail = ''): FindItem => ({ id, group: 'Asset', label, keywords, detail });

describe('rankFind', () => {
  const items = [
    item('a', 'Forklift 02', 'ble-17a3 forklift'),
    item('b', 'Handheld Scanner 05', 'ble-1e5f scanner'),
    item('c', 'Pallet P-1054', 'wh c3 14'),
    item('d', 'Forklift 01', 'ble-0aa1 forklift'),
    item('e', 'Scanner bay', '', 'Zone · Picking'),
  ];

  it('needs every word to match, in the label, keywords or detail', () => {
    expect(rankFind(items, 'scanner 05').map((found) => found.id)).toEqual(['b']);
    expect(rankFind(items, 'picking').map((found) => found.id)).toEqual(['e']);
    expect(rankFind(items, 'scanner zebra')).toEqual([]);
  });

  it('matches tags whatever their punctuation and case', () => {
    expect(rankFind(items, 'BLE 17A3').map((found) => found.id)).toEqual(['a']);
    expect(normalizeFind(' BLE-17A3 ')).toBe('ble 17a3');
  });

  it('ranks an exact label, then a prefix, then a contained label, then keyword matches', () => {
    const ranked = [item('k', 'Bay', 'forklift'), item('p', 'Forklift charger'), item('x', 'Forklift'), item('c', 'Spare forklift')];
    expect(rankFind(ranked, 'forklift').map((found) => found.id)).toEqual(['x', 'p', 'c', 'k']);
  });

  it('returns nothing for an empty query and at most the limit', () => {
    expect(rankFind(items, '  ')).toEqual([]);
    expect(rankFind(items, 'forklift', 1).length).toBe(1);
  });
});
