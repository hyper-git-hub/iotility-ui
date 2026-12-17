import { Breadcrumb } from '@iotility/shared-ui';
import { SIDEBAR_MENU } from './sidebar/menu.config';

/**
 * FleetPoint's breadcrumb trail (PAGE_TRAIL), built from the sidebar menu so the two never
 * disagree: FleetPoint › section. The menu's group headings (Operations, Insights, Admin…) are
 * left out. A section's own page ends at FleetPoint; a page below it (a record, a tab) links
 * back to the section. Inside IoTility FleetPoint lives under /fleetpoint; standalone it is at
 * the root, so links keep whichever base the URL has.
 */
export function fleetpointTrail(url: string): Breadcrumb[] {
  const base = url.startsWith('/fleetpoint') ? '/fleetpoint' : '';
  const path = url.slice(base.length).split(/[?#]/)[0] || '/';
  const trail: Breadcrumb[] = [{ label: 'FleetPoint', link: `${base}/dashboard` }];
  for (const group of SIDEBAR_MENU) {
    for (const item of group.items) {
      if (path === item.route) return trail;
      if (path.startsWith(`${item.route}/`)) return [...trail, { label: item.label, link: base + item.route }];
    }
  }
  return trail;
}
