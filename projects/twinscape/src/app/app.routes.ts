import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { workspaceScopeGuard } from './shared/workspace/workspace-scope';
import { WorkspaceLinks } from './pages/buildings/workspace/sb-links';
import { AssetLinks } from './pages/assets/workspace/at-links';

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
        data: { bare: true },
        loadComponent: () => import('./pages/buildings/buildings-portfolio-page').then((module) => module.BuildingsPortfolioPage),
      },
      {
        path: 'vertical/buildings/:site',
        canActivate: [workspaceScopeGuard(() => inject(WorkspaceLinks).scope)],
        runGuardsAndResolvers: 'pathParamsChange',
        children: [
          {
            path: '',
            pathMatch: 'full',
            title: 'Twinscape | Building Summary',
            loadComponent: () =>
              import('./pages/buildings/building-details-page').then(
                (module) => module.BuildingDetailsPage,
              ),
          },
          {
            path: 'overview',
            title: 'Twinscape | Overview',
            loadComponent: () => import('./pages/buildings/overview/overview-page').then((module) => module.OverviewPage),
          },
          {
            path: 'map',
            title: 'Twinscape | Building Map',
            loadComponent: () => import('./pages/buildings/map/building-map-page').then((module) => module.BuildingMapPage),
          },
          {
            path: 'cameras',
            title: 'Twinscape | Live Cameras',
            loadComponent: () => import('./pages/buildings/cameras/cameras-page').then((module) => module.CamerasPage),
          },
          {
            path: 'devices',
            title: 'Twinscape | Devices & Groups',
            loadComponent: () => import('./pages/buildings/devices/devices-page').then((module) => module.DevicesPage),
          },
          {
            path: 'utilities',
            title: 'Twinscape | Utilities & Reports',
            loadComponent: () => import('./pages/buildings/utilities/utilities-page').then((module) => module.UtilitiesPage),
          },
          {
            path: 'occupancy',
            title: 'Twinscape | Occupancy',
            loadComponent: () => import('./pages/buildings/occupancy/occupancy-page').then((module) => module.OccupancyPage),
          },
          {
            path: 'automations',
            title: 'Twinscape | Automations & Schedules',
            loadComponent: () => import('./pages/buildings/automations/automations-page').then((module) => module.AutomationsPage),
          },
          {
            path: 'alerts',
            title: 'Twinscape | Alerts & Events',
            loadComponent: () => import('./pages/buildings/alerts/alerts-page').then((module) => module.AlertsPage),
          },
          {
            path: 'tenants',
            title: 'Twinscape | Tenants & Leases',
            loadComponent: () => import('./pages/buildings/tenants/tenants-page').then((module) => module.TenantsPage),
          },
          {
            path: 'settings',
            title: 'Twinscape | Users & Settings',
            loadComponent: () => import('./pages/buildings/settings/settings-page').then((module) => module.SettingsPage),
          },
          {
            path: 'floor-plan',
            title: 'Twinscape | Floor Plan Builder',
            loadComponent: () => import('./pages/buildings/floor-plan/floor-plan-builder-page').then((module) => module.FloorPlanBuilderPage),
          },
        ],
      },
      {
        path: 'vertical/assets',
        title: 'Twinscape | Indoor Assets Portfolio',
        data: { bare: true },
        loadComponent: () => import('./pages/assets/portfolio/at-portfolio-page').then((module) => module.AtPortfolioPage),
      },
      {
        path: 'vertical/assets/:site',
        canActivate: [workspaceScopeGuard(() => inject(AssetLinks).scope)],
        runGuardsAndResolvers: 'pathParamsChange',
        children: [
          {
            path: '',
            pathMatch: 'full',
            title: 'Twinscape | Facility Overview',
            loadComponent: () => import('./pages/assets/summary/at-summary-page').then((module) => module.AtSummaryPage),
          },
          {
            path: 'dashboard',
            title: 'Twinscape | Asset Dashboard',
            loadComponent: () => import('./pages/assets/dashboard/at-dashboard-page').then((module) => module.AtDashboardPage),
          },
          {
            path: 'playback',
            title: 'Twinscape | Playback',
            loadComponent: () => import('./pages/assets/playback/at-playback-page').then((module) => module.AtPlaybackPage),
          },
          {
            path: 'overview',
            title: 'Twinscape | Indoor Asset Overview',
            loadComponent: () => import('./pages/assets/overview/at-overview-page').then((module) => module.AtOverviewPage),
          },
          {
            path: 'registry',
            title: 'Twinscape | Assets',
            loadComponent: () => import('./pages/assets/registry/at-registry-page').then((module) => module.AtRegistryPage),
          },
          {
            path: 'map',
            title: 'Twinscape | Live Map',
            loadComponent: () => import('./pages/assets/map/at-map-page').then((module) => module.AtMapPage),
          },
          {
            path: 'custody',
            title: 'Twinscape | Custody',
            loadComponent: () => import('./pages/assets/custody/at-custody-page').then((module) => module.AtCustodyPage),
          },
          {
            path: 'maintenance',
            title: 'Twinscape | Maintenance',
            loadComponent: () => import('./pages/assets/maintenance/at-maintenance-page').then((module) => module.AtMaintenancePage),
          },
          {
            path: 'disposals',
            title: 'Twinscape | Disposals',
            loadComponent: () => import('./pages/assets/disposals/at-disposals-page').then((module) => module.AtDisposalsPage),
          },
          {
            path: 'alerts',
            title: 'Twinscape | Asset Alerts',
            loadComponent: () => import('./pages/assets/alerts/at-alerts-page').then((module) => module.AtAlertsPage),
          },
          {
            path: 'zones',
            title: 'Twinscape | Safety Zones',
            loadComponent: () => import('./pages/assets/zones/at-zones-page').then((module) => module.AtZonesPage),
          },
          {
            path: 'compliance',
            title: 'Twinscape | Zone Compliance',
            loadComponent: () => import('./pages/assets/compliance/at-compliance-page').then((module) => module.AtCompliancePage),
          },
          {
            path: 'people',
            title: 'Twinscape | People & Staff',
            loadComponent: () => import('./pages/assets/people/at-people-page').then((module) => module.AtPeoplePage),
          },
          {
            path: 'reports',
            title: 'Twinscape | Asset Reports',
            loadComponent: () => import('./pages/assets/reports/at-reports-page').then((module) => module.AtReportsPage),
          },
          {
            path: 'infrastructure',
            title: 'Twinscape | Infrastructure',
            loadComponent: () => import('./pages/assets/infrastructure/at-infrastructure-page').then((module) => module.AtInfrastructurePage),
          },
          {
            path: 'settings',
            title: 'Twinscape | Asset Settings',
            loadComponent: () => import('./pages/assets/settings/at-settings-page').then((module) => module.AtSettingsPage),
          },
        ],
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
