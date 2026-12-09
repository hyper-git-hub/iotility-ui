import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./layout/twinscape-layout').then((module) => module.TwinscapeLayout),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'home' },
      {
        path: 'home',
        title: 'Twinscape | IoTility Digital Twin Platform',
        loadComponent: () => import('./pages/home/home-page').then((module) => module.HomePage),
      },
      {
        path: 'vertical/buildings',
        title: 'Twinscape | Buildings Portfolio',
        loadComponent: () =>
          import('./pages/buildings/buildings-portfolio-page').then(
            (module) => module.BuildingsPortfolioPage,
          ),
      },
      {
        path: 'vertical/buildings/overview',
        title: 'Twinscape | Overview',
        loadComponent: () => import('./pages/buildings/overview/overview-page').then((module) => module.OverviewPage),
      },
      {
        path: 'vertical/buildings/map',
        title: 'Twinscape | Building Map',
        loadComponent: () => import('./pages/buildings/map/building-map-page').then((module) => module.BuildingMapPage),
      },
      {
        path: 'vertical/buildings/cameras',
        title: 'Twinscape | Live Cameras',
        loadComponent: () => import('./pages/buildings/cameras/cameras-page').then((module) => module.CamerasPage),
      },
      {
        path: 'vertical/buildings/devices',
        title: 'Twinscape | Devices & Groups',
        loadComponent: () => import('./pages/buildings/devices/devices-page').then((module) => module.DevicesPage),
      },
      {
        path: 'vertical/buildings/utilities',
        title: 'Twinscape | Utilities & Reports',
        loadComponent: () => import('./pages/buildings/utilities/utilities-page').then((module) => module.UtilitiesPage),
      },
      {
        path: 'vertical/buildings/occupancy',
        title: 'Twinscape | Occupancy',
        loadComponent: () => import('./pages/buildings/occupancy/occupancy-page').then((module) => module.OccupancyPage),
      },
      {
        path: 'vertical/buildings/automations',
        title: 'Twinscape | Automations & Schedules',
        loadComponent: () => import('./pages/buildings/automations/automations-page').then((module) => module.AutomationsPage),
      },
      {
        path: 'vertical/buildings/alerts',
        title: 'Twinscape | Alerts & Events',
        loadComponent: () => import('./pages/buildings/alerts/alerts-page').then((module) => module.AlertsPage),
      },
      {
        path: 'vertical/buildings/settings',
        title: 'Twinscape | Users & Settings',
        loadComponent: () => import('./pages/buildings/settings/settings-page').then((module) => module.SettingsPage),
      },
      {
        path: 'vertical/buildings/floor-plan',
        title: 'Twinscape | Floor Plan Builder',
        loadComponent: () => import('./pages/buildings/floor-plan/floor-plan-builder-page').then((module) => module.FloorPlanBuilderPage),
      },
      {
        path: 'vertical/buildings/:slug',
        title: 'Twinscape | Building',
        loadComponent: () =>
          import('./pages/buildings/building-details-page').then(
            (module) => module.BuildingDetailsPage,
          ),
      },
      {
        path: 'vertical/:id',
        title: 'Twinscape',
        loadComponent: () =>
          import('./pages/vertical/vertical-page').then((module) => module.VerticalPage),
      },
      { path: '**', redirectTo: 'home' },
    ],
  },
];
