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
        path: 'vertical/:id',
        title: 'Twinscape',
        loadComponent: () =>
          import('./pages/vertical/vertical-page').then((module) => module.VerticalPage),
      },
      { path: '**', redirectTo: 'home' },
    ],
  },
];
