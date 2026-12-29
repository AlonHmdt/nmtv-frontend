import './app/remote/invitation';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { SwUpdate } from '@angular/service-worker';
import { NavigationError, Router } from '@angular/router';

function reportFailure(detail: string) {
  window.dispatchEvent(new CustomEvent('nmtv-failure', { detail }));
}

bootstrapApplication(App, appConfig)
  .then(app => {
    app.injector.get(SwUpdate).unrecoverable.subscribe(() => reportFailure('service-worker'));
    app.injector.get(Router).events.subscribe(event => {
      if (event instanceof NavigationError) reportFailure('route');
    });
  })
  .catch(error => {
    console.error('NMTV bootstrap failed', error);
    reportFailure('bootstrap');
  });
