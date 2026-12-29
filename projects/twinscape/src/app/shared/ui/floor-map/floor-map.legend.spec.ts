import { floorMapLegend } from './floor-map.legend';

describe('floorMapLegend', () => {
  it('lists every state quietest first in the status palette, with page wording', () => {
    const legend = floorMapLegend({ palette: 'status', labels: { offline: 'Not seen 2 h+' } });
    expect(legend.map((entry) => (entry.kind === 'state' ? entry.state : null))).toEqual(['normal', 'idle', 'stale', 'offline', 'alarm']);
    expect(legend.find((entry) => entry.kind === 'state' && entry.state === 'offline')!.label).toBe('Not seen 2 h+');
  });

  it('lists device types with their registry names in the type palette', () => {
    const legend = floorMapLegend({ palette: 'type', types: ['asset', 'reader'] });
    expect(legend.map((entry) => entry.label)).toEqual(['Assets', 'Readers']);
  });

  it('adds ghost, halo and zone keys only when asked', () => {
    expect(floorMapLegend({ palette: 'status', states: [] })).toEqual([]);
    const legend = floorMapLegend({ palette: 'status', states: [], ghost: 'Read at gates', halo: 'BLE accuracy', zones: ['alert', 'restricted'] });
    expect(legend.map((entry) => entry.kind)).toEqual(['ghost', 'halo', 'zone', 'zone']);
  });
});
