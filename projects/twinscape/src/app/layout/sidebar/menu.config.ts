export interface MenuItem {
  label: string;
  /** Absolute app route; `routeFor()` adds the remote prefix when hosted under /twinscape. */
  route: string;
  /** SVG path data drawn with `currentColor`, so the item inherits the sidebar's text colour. */
  icon: string;
}

export interface MenuGroup {
  title: string;
  items: MenuItem[];
}

export const SIDEBAR_MENU: MenuGroup[] = [
  {
    title: 'Overview',
    items: [
      {
        label: 'Home',
        route: '/home',
        icon: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4.5v-5.5h-7V20H5a1 1 0 0 1-1-1z',
      },
    ],
  },
  {
    title: 'Verticals',
    items: [
      {
        label: 'Buildings',
        route: '/vertical/buildings',
        icon: 'M4 21V6a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M13 10h5a1 1 0 0 1 1 1v10M2 21h20M7 9h2M7 13h2M7 17h2M16 14h1M16 17h1',
      },
      {
        label: 'Cities & Towns',
        route: '/vertical/cities',
        icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3.6 9h16.8M3.6 15h16.8M12 3c2.4 2.4 3.6 5.4 3.6 9s-1.2 6.6-3.6 9c-2.4-2.4-3.6-5.4-3.6-9S9.6 5.4 12 3',
      },
      {
        label: 'Indoor Asset Tracker',
        route: '/vertical/assets',
        icon: 'M12 3 4 7.5v9L12 21l8-4.5v-9L12 3M4 7.5 12 12l8-4.5M12 12v9',
      },
    ],
  },
];
