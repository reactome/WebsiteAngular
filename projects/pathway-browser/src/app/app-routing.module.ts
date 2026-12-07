import { Routes } from '@angular/router';
import { ViewportComponent } from './viewport/viewport.component';
import { RenderComponent } from './render/render.component';
import { RENDER_FIGURE } from './render/render-reuse-strategy';
import { inject, provideEnvironmentInitializer } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatIconRegistry } from '@angular/material/icon';
import { IconService } from './services/icon.service';
import { provideUiTour } from 'ngx-ui-tour-md-menu';
import { provideGsaServer } from './viewport/analysis-form/gsa-config';
import { environment } from '../environments/environment';

const registerPathwayBrowserIcons = () => {
  const matIconRegistry = inject(MatIconRegistry);
  const domSanitizer = inject(DomSanitizer);
  const iconService = inject(IconService);

  const speciesIcon = iconService.getSpeciesIcons();
  const generalIcons = iconService.getGeneralIcons();
  const reactomeSubjectIcons = iconService.getReactomeSubjectIcons();
  const connectors = iconService.getConnectors();

  matIconRegistry.registerFontClassAlias('symbols', 'material-symbols-rounded');
  // One icon font (spec 034): a <mat-icon> without a fontSet draws with
  // Material Symbols Rounded, not Material Icons, which the site no longer loads.
  // 'mat-ligature-font' keeps [fontIcon] drawing its name as a ligature, and
  // 'icon-filled' draws it filled, as Material Icons did (src/styles.scss).
  matIconRegistry.setDefaultFontSetClass(
    'material-symbols-rounded',
    'mat-ligature-font',
    'icon-filled'
  );

  speciesIcon.forEach((icon) => {
    matIconRegistry.addSvgIcon(
      icon.name,
      domSanitizer.bypassSecurityTrustResourceUrl(`assets/icons/species/${icon.route}.svg`)
    );
  });

  generalIcons.forEach((icon) => {
    matIconRegistry.addSvgIcon(
      icon.name,
      domSanitizer.bypassSecurityTrustResourceUrl(`assets/icons/general/${icon.route}.svg`)
    );
  });

  connectors.forEach((connector) => {
    matIconRegistry.addSvgIcon(
      connector.name,
      domSanitizer.bypassSecurityTrustResourceUrl(`assets/connector/${connector.route}.svg`)
    );
  });

  Object.values(reactomeSubjectIcons).forEach((icon) => {
    matIconRegistry.addSvgIcon(
      icon.name,
      domSanitizer.bypassSecurityTrustResourceUrl(`assets/icons/reactome-subject/${icon.route}.svg`)
    );
  });
};

export const routes: Routes = [
  // Headless rendering: /render and /render/:pathwayId draw a pathway with no
  // panels or navigation and announce when they are finished, so a build step
  // or a service can take the result. Declared before the catch-all matcher
  // below, which would otherwise read "render" as a stable identifier.
  {
    path: 'render',
    providers: [provideEnvironmentInitializer(registerPathwayBrowserIcons)],
    children: [
      // A move to the next figure recreates the component (render-navigation.ts).
      { path: '', component: RenderComponent, data: { [RENDER_FIGURE]: true } },
      { path: ':pathwayId', component: RenderComponent, data: { [RENDER_FIGURE]: true } },
    ],
  },
  {
    matcher: (segments) => {
      const [pathwayId] = segments;
      return pathwayId ? { consumed: segments, posParams: { pathwayId } } : { consumed: segments };
    },
    providers: [
      // ngx-ui-tour 16 stopped providing TourService in root, so it has to be
      // provided explicitly or the GSA form's tour anchors fail with NG0201 and
      // take the whole viewport down. It belongs here rather than in the root
      // ApplicationConfig: the tour is only reachable through the lazily loaded
      // Pathway Browser, and providing it at the root pulled ngx-ui-tour +
      // ngx-ui-tour-core (~275 kB) into the initial bundle.
      provideUiTour(),
      // Where ReactomeGSA delivers this deployment's results. Here for the same
      // reason: the form lives behind this route, and configuring it at the root
      // pulled the whole library into the initial bundle.
      provideGsaServer(environment.gsaServer),
      provideEnvironmentInitializer(registerPathwayBrowserIcons),
    ],
    component: ViewportComponent,
  },
];
