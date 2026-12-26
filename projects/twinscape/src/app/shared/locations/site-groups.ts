/** A place that holds several locations: a campus, a hospital compound, a business park… */
export interface LocationParent {
  readonly id: string;
  readonly name: string;
}

/** A top-level location: one standing alone, or a parent site with the locations inside it. */
export interface SiteGroup<P extends LocationParent> {
  /** The location's own id when it stands alone, otherwise the parent's id. */
  readonly id: string;
  readonly name: string;
  readonly parent: P | null;
  /** Ids of its locations in the given order; one for a location standing alone. */
  readonly members: readonly string[];
}

/** Groups locations by the site they stand on, keeping their order; the site sits where its first member was. */
export function siteGroups<T, P extends LocationParent>(
  items: readonly T[],
  idOf: (item: T) => string,
  nameOf: (item: T) => string,
  parentOf: (item: T) => P | null | undefined,
): SiteGroup<P>[] {
  const groups: SiteGroup<P>[] = [];
  const byParent = new Map<string, string[]>();
  for (const item of items) {
    const parent = parentOf(item);
    if (!parent) {
      groups.push({ id: idOf(item), name: nameOf(item), parent: null, members: [idOf(item)] });
      continue;
    }
    const members = byParent.get(parent.id);
    if (members) {
      members.push(idOf(item));
      continue;
    }
    const first = [idOf(item)];
    byParent.set(parent.id, first);
    groups.push({ id: parent.id, name: parent.name, parent, members: first });
  }
  return groups;
}
