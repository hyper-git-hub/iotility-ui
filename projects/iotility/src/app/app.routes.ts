import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './shared/guards/auth.guard';
import { loadFederatedModule } from './shared/federation';

const fleetpointDashboard = 'fleetpoint/dashboard';

/** A remote's exposed routes, retried through federation if the remote was not up at bootstrap. */
const remoteRoutes = (remoteName: string): Promise<Routes> =>
  loadFederatedModule<{ routes: Routes }>(remoteName, './Routes').then((module) => module.routes);

/** Shows the onboarding home page only until the user has visited another app. */
const returningUser = () => localStorage.getItem('firstLoginCompleted') === 'true';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'home',
  },
  {
    path: 'auth',
    canMatch: [guestGuard],
    loadChildren: () => import('./auth/auth.routes').then((module) => module.AUTH_ROUTES),
  },

  {
    path: '',
    canMatch: [authGuard],
    loadComponent: () => import('./layout/host-layout').then((module) => module.HostLayout),
    // One layout instance for every host page, so the sidebar stays mounted (and its active pill can slide)
    // when moving between Home and the other sections.
    children: [
      {
        path: 'home',
        title: 'Home | IoTility',
        children: [
          {
            path: '',
            canMatch: [returningUser],
            loadComponent: () => import('./pages/home/home-dashboard/home-dashboard').then((module) => module.HomeDashboardPage),
          },
          {
            path: '',
            loadComponent: () => import('./pages/home/home-page').then((module) => module.HomePage),
          },
        ],
      },
      {
        path: 'users',
        title: 'Users | IoTility',
        loadComponent: () => import('./pages/users/users-page').then((module) => module.UsersPage),
      },
      {
        path: 'settings',
        title: 'Settings | IoTility',
        loadComponent: () =>
          import('./pages/settings/settings-page').then((module) => module.SettingsPage),
      },
      {
        path: 'billing',
        title: 'Billing | IoTility',
        loadComponent: () =>
          import('./pages/billing/billing-page').then((module) => module.BillingPage),
      },
      {
        path: 'help',
        title: 'Help | IoTility',
        loadComponent: () => import('./pages/help/help-page').then((module) => module.HelpPage),
      },
    ],
  },

  {
    path: 'fleetpoint',
    canMatch: [authGuard],
    loadChildren: () => remoteRoutes('fleetpoint'),
  },
  {
    path: 'twinscape',
    canMatch: [authGuard],
    loadChildren: () => remoteRoutes('twinscape'),
  },
  { path: 'fleet', redirectTo: fleetpointDashboard },

  {
    path: '**',
    redirectTo: 'home',
  },
];
