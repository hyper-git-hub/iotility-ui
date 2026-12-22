import { siteGroups } from './site-groups';

describe('siteGroups', () => {
  const campus = { id: 'uni', name: 'University' };
  const items = [
    { id: 'tower', parent: null },
    { id: 'library', parent: campus },
    { id: 'depot', parent: null },
    { id: 'hostel', parent: campus },
  ];

  it('keeps standalone locations and gathers a site at its first member', () => {
    const groups = siteGroups(items, (item) => item.id, (item) => item.id, (item) => item.parent);
    expect(groups.map((group) => [group.id, group.members])).toEqual([
      ['tower', ['tower']],
      ['uni', ['library', 'hostel']],
      ['depot', ['depot']],
    ]);
    expect(groups[1].parent).toBe(campus);
  });
});
