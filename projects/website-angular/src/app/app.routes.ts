import { HOME_TITLE } from '../utils/page-title';
import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';

export const routes: Routes = [
  //Home Page
  {
    path: '',
    title: HOME_TITLE,
    loadComponent: () => import('./home-page/home-page.component').then((m) => m.HomePageComponent),
    pathMatch: 'full',
  },

  /* Non - CMS Pages Below this Line */
  // Illuminating the Druggable Genome: which Reactome pathways a protein is
  // associated with, from the IDG portal's interaction data.
  {
    path: 'idg',
    title: 'IDG',
    loadComponent: () => import('./idg/idg-page.component').then((m) => m.IdgPageComponent),
    pathMatch: 'full',
  },

  //News Pages
  {
    path: 'about/news',
    title: 'News',
    loadComponent: () =>
      import('./article/article-page/article-page.component').then((m) => m.ArticlePageComponent),
    pathMatch: 'full',
  },
  {
    path: 'about/news/:slug',
    loadComponent: () =>
      import('./article/article/article.component').then((m) => m.ArticleComponent),
    pathMatch: 'full',
  },
  {
    path: 'about/logo',
    title: 'Our Logo',
    loadComponent: () =>
      import('./about/logo-page/logo-page.component').then((m) => m.LogoPageComponent),
    pathMatch: 'full',
  },
  {
    path: 'about/release-calendar',
    title: 'Release Calendar',
    loadComponent: () =>
      import('./about/release-calendar/release-calendar.component').then(
        (m) => m.ReleaseCalendarComponent
      ),
    pathMatch: 'full',
  },
  {
    path: 'about/editorial-calendar',
    title: 'Editorial Calendar',
    loadComponent: () =>
      import('./about/editorial-calendar/editorial-calendar.component').then(
        (m) => m.EditorialCalendarComponent
      ),
    pathMatch: 'full',
  },

  //Community Pages
  {
    path: 'community/partners',
    title: 'Partners',
    loadComponent: () =>
      import('./community/partners/partners.component').then((m) => m.PartnersComponent),
    pathMatch: 'full',
  },
  {
    path: 'community/resources',
    title: 'Resources',
    loadComponent: () =>
      import('./community/resources/resources.component').then((m) => m.ResourcesComponent),
    pathMatch: 'full',
  },
  {
    path: 'community/collaboration',
    title: 'Collaboration',
    loadComponent: () =>
      import('./community/collaboration/collaboration.component').then(
        (m) => m.CollaborationComponent
      ),
    pathMatch: 'full',
  },
  {
    path: 'community/icon-lib',
    title: 'Icon Library',
    loadComponent: () =>
      import('./community/icon-lib/icon-lib.component').then((m) => m.IconLibComponent),
    pathMatch: 'full',
  },
  {
    path: 'community/icon-lib/:id',
    title: 'Icon Library',
    loadComponent: () =>
      import('./community/icon-lib/icon-lib.component').then((m) => m.IconLibComponent),
    pathMatch: 'full',
  },
  {
    path: 'community/contributors',
    title: 'Contributors',
    loadComponent: () =>
      import('./content/contributors/contributors.component').then((m) => m.ContributorsComponent),
    pathMatch: 'full',
  },

  //Documentation Pages
  {
    path: 'documentation/faq',
    title: 'FAQ',
    loadComponent: () => import('./documentation/faq/faq.component').then((m) => m.FaqComponent),
    pathMatch: 'full',
  },

  //Download Page
  {
    path: 'download-data',
    title: 'Download Data',
    loadComponent: () =>
      import('./download-data/download-data.component').then((m) => m.DownloadDataComponent),
    pathMatch: 'full',
  },

  //Reactome Research Spotlights
  {
    path: 'content/reactome-research-spotlight',
    title: 'Research Spotlight',
    loadComponent: () =>
      import('./article/article-page/article-page.component').then((m) => m.ArticlePageComponent),
    pathMatch: 'full',
  },
  {
    path: 'content/reactome-research-spotlight/:slug',
    loadComponent: () =>
      import('./article/article/article.component').then((m) => m.ArticleComponent),
    pathMatch: 'full',
  },

  //Content Pages (TOC, DOI, Schema)
  {
    path: 'content/toc',
    title: 'Table of Contents',
    loadComponent: () => import('./content/toc/toc.component').then((m) => m.TocComponent),
    pathMatch: 'full',
  },
  {
    path: 'content/doi',
    title: 'DOIs',
    loadComponent: () => import('./content/doi/doi.component').then((m) => m.DoiComponent),
    pathMatch: 'full',
  },
  // Keep legacy /content/schema routes working by loading the same
  // SchemaComponent so parameter resolution works identically.
  {
    path: 'content/schema',
    title: 'Data Schema',
    loadComponent: () => import('./content/schema/schema.component').then((m) => m.SchemaComponent),
    pathMatch: 'full',
  },
  {
    path: 'content/schema/:className',
    loadComponent: () => import('./content/schema/schema.component').then((m) => m.SchemaComponent),
    pathMatch: 'full',
  },
  // The legacy schema browser addressed instances as
  // /content/schema/:className/instance/:dbId. There is no /content/schema
  // equivalent of the flat form, so send both instance shapes to the
  // /dataSchema routes that replaced them.
  {
    path: 'content/schema/:className/instance/:dbId',
    redirectTo: 'dataSchema/:className/:dbId',
    pathMatch: 'full',
  },
  {
    path: 'content/schema/:className/instance',
    redirectTo: 'dataSchema/:className',
    pathMatch: 'full',
  },

  // New routes for dataSchema (replaces the previous content/schema)
  {
    path: 'dataSchema',
    title: 'Data Schema',
    loadComponent: () => import('./content/schema/schema.component').then((m) => m.SchemaComponent),
    pathMatch: 'full',
  },
  {
    path: 'dataSchema/:className',
    loadComponent: () => import('./content/schema/schema.component').then((m) => m.SchemaComponent),
    pathMatch: 'full',
  },
  // The old form carried a literal "instance" segment that wasn't routable on
  // its own (it showed up as a dead breadcrumb crumb), so redirect it to the
  // flat /dataSchema/:className/:dbId form to keep existing links working.
  {
    path: 'dataSchema/:className/instance/:dbId',
    redirectTo: 'dataSchema/:className/:dbId',
    pathMatch: 'full',
  },
  // Same segment with no dbId behind it: fall back to the class page.
  {
    path: 'dataSchema/:className/instance',
    redirectTo: 'dataSchema/:className',
    pathMatch: 'full',
  },
  {
    path: 'dataSchema/:className/:dbId',
    loadComponent: () => import('./content/schema/schema.component').then((m) => m.SchemaComponent),
    pathMatch: 'full',
  },

  //Detail Pages
  {
    path: 'content/detail/interactor/:acc',
    loadComponent: () =>
      import('./content/detail/interactor-detail/interactor-detail.component').then(
        (m) => m.InteractorDetailComponent
      ),
  },
  {
    path: 'content/detail/icon/:id',
    loadComponent: () =>
      import('./content/detail/icon-detail/icon-detail.component').then(
        (m) => m.IconDetailComponent
      ),
  },
  {
    path: 'content/detail/person/:id',
    loadComponent: () =>
      import('./content/detail/person-detail/person-detail.component').then(
        (m) => m.PersonDetailComponent
      ),
  },
  {
    path: 'content/detail/:id',
    loadComponent: () => import('./content/detail/detail.component').then((m) => m.DetailComponent),
  },

  //Search Pages
  {
    path: 'content/query',
    title: 'Search',
    loadComponent: () => import('./search/search.component').then((m) => m.SearchComponent),
  },

  //API Documentation (Swagger UI)
  {
    path: 'ContentService',
    title: 'Content Service API',
    loadComponent: () =>
      import('./swagger-page/swagger-page.component').then((m) => m.SwaggerPageComponent),
    data: { serviceName: 'ContentService' },
  },
  {
    path: 'AnalysisService',
    title: 'Analysis Service API',
    loadComponent: () =>
      import('./swagger-page/swagger-page.component').then((m) => m.SwaggerPageComponent),
    data: { serviceName: 'AnalysisService' },
  },

  // Old reactome.org addresses with a clear new home. The site's own content
  // does not use them -- the link check refuses a link that only a redirect
  // would rescue -- but other people's pages, bookmarks and citations do.
  { path: 'what-is-reactome', redirectTo: 'about/what-is-reactome', pathMatch: 'full' },
  { path: 'license', redirectTo: 'about/license', pathMatch: 'full' },
  { path: 'icon-lib', redirectTo: 'community/icon-lib', pathMatch: 'full' },
  { path: 'icon-lib/:id', redirectTo: 'community/icon-lib/:id' },
  { path: 'icon-info', redirectTo: 'documentation/icon-info', pathMatch: 'full' },
  { path: 'content/contributors', redirectTo: 'community/contributors', pathMatch: 'full' },
  { path: 'userguide', redirectTo: 'documentation/userguide', pathMatch: 'full' },
  { path: 'userguide/:page', redirectTo: 'documentation/userguide/:page' },
  { path: 'user/guide/:page', redirectTo: 'documentation/userguide/:page' },
  { path: 'dev', redirectTo: 'documentation/dev', pathMatch: 'full' },
  { path: 'dev/:page', redirectTo: 'documentation/dev/:page' },
  { path: 'dev/:section/:page', redirectTo: 'documentation/dev/:section/:page' },
  {
    // ReactomeGSA's landing page on reactome.org was a separate app, with any
    // path beneath it (/gsa/home). Its wizard is built into the Pathway
    // Browser here; the server answers this with a 301 too. Any query is
    // dropped on purpose: the old app's parameters mean nothing here.
    path: 'gsa',
    children: [
      {
        path: '**',
        redirectTo: () =>
          inject(Router).createUrlTree(['/PathwayBrowser'], {
            queryParams: { analysisTab: 'quantitative' },
          }),
      },
    ],
  },
  {
    // The old site's tag pages, /tag/<name> (/tag/release listed the release
    // news), and anything beneath one. This site has no tag pages; the News
    // page is theirs. The server answers these with a 301 too.
    path: 'tag',
    children: [{ path: '**', redirectTo: () => inject(Router).createUrlTree(['/about/news']) }],
  },
  {
    // The training page is gone; its materials are a section of Documentation.
    path: 'community/training',
    pathMatch: 'full',
    redirectTo: () =>
      inject(Router).createUrlTree(['/documentation'], {
        fragment: 'Introduction_to_the_Reactome_Pathway_Knowledgebase',
      }),
  },

  // The not-found page, as the content pages show it for an address they do
  // not have; `data.notFound` tells the page there is no address to name.
  {
    path: '404',
    title: 'Page not found',
    data: { notFound: true },
    loadComponent: () => import('./page/page.component').then((m) => m.PageComponent),
  },
  /* Non - CMS Pages Above this Line */

  //CMS Pages
  {
    path: '**',
    loadComponent: () => import('./page/page.component').then((m) => m.PageComponent),
  },
];
