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
