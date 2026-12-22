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
        path: 'vertical/buildings/tenants',
        title: 'Twinscape | Tenants & Leases',
        loadComponent: () => import('./pages/buildings/tenants/tenants-page').then((module) => module.TenantsPage),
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
        path: 'vertical/assets',
        title: 'Twinscape | Indoor Asset Overview',
        loadComponent: () => import('./pages/assets/overview/at-overview-page').then((module) => module.AtOverviewPage),
      },
      {
        path: 'vertical/assets/registry',
        title: 'Twinscape | Assets',
        loadComponent: () => import('./pages/assets/registry/at-registry-page').then((module) => module.AtRegistryPage),
      },
      {
        path: 'vertical/assets/map',
        title: 'Twinscape | Live Map',
        loadComponent: () => import('./pages/assets/map/at-map-page').then((module) => module.AtMapPage),
      },
      {
        path: 'vertical/assets/custody',
        title: 'Twinscape | Custody',
        loadComponent: () => import('./pages/assets/custody/at-custody-page').then((module) => module.AtCustodyPage),
      },
      {
        path: 'vertical/assets/maintenance',
        title: 'Twinscape | Maintenance',
        loadComponent: () => import('./pages/assets/maintenance/at-maintenance-page').then((module) => module.AtMaintenancePage),
      },
      {
        path: 'vertical/assets/disposals',
        title: 'Twinscape | Disposals',
        loadComponent: () => import('./pages/assets/disposals/at-disposals-page').then((module) => module.AtDisposalsPage),
      },
      {
        path: 'vertical/assets/alerts',
        title: 'Twinscape | Asset Alerts',
        loadComponent: () => import('./pages/assets/alerts/at-alerts-page').then((module) => module.AtAlertsPage),
      },
      {
        path: 'vertical/assets/zones',
        title: 'Twinscape | Safety Zones',
        loadComponent: () => import('./pages/assets/zones/at-zones-page').then((module) => module.AtZonesPage),
      },
      {
        path: 'vertical/assets/people',
        title: 'Twinscape | Patients & Staff',
        loadComponent: () => import('./pages/assets/people/at-people-page').then((module) => module.AtPeoplePage),
      },
      {
        path: 'vertical/assets/clients',
        title: 'Twinscape | Clients',
        loadComponent: () => import('./pages/assets/clients/at-clients-page').then((module) => module.AtClientsPage),
      },
      {
        path: 'vertical/assets/reports',
        title: 'Twinscape | Asset Reports',
        loadComponent: () => import('./pages/assets/reports/at-reports-page').then((module) => module.AtReportsPage),
      },
      {
        path: 'vertical/assets/infrastructure',
        title: 'Twinscape | Infrastructure',
        loadComponent: () => import('./pages/assets/infrastructure/at-infrastructure-page').then((module) => module.AtInfrastructurePage),
      },
      {
        path: 'vertical/assets/settings',
        title: 'Twinscape | Asset Settings',
        loadComponent: () => import('./pages/assets/settings/at-settings-page').then((module) => module.AtSettingsPage),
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
