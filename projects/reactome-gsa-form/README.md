# Reactome GSA Form

[![npm version](https://badge.fury.io/js/reactome-gsa-form.svg)](https://badge.fury.io/js/reactome-gsa-form)
[![npm downloads a month](https://img.shields.io/npm/dm/reactome-gsa-form.svg)](https://img.shields.io/npm/dm/reactome-gsa-form.svg)

This Angular library embeds UI to query Reactome GSA APIs and create reactome analysis.

## Compatibility

| reactome-gsa-form version | angular version |
| ------------------------- | --------------- |
| 19.X.X                    | 19.X.X          |

## Install

```
npm install --save reactome-gsa-form reactome-table
```

## Usage

### styles.scss

```scss
@use 'reactome-table';
@use 'reactome-gsa-form';

@include reactome-table.configure-table-globals; // Important as reactome-gsa-form relies on reactome-table styles
@include reactome-gsa-form.configure-gsa-form();
// If You want to use a different symbol version from the default
body {
  --reactome-table-symbols-font-family: 'Material Symbols Outlined';
  --reactome-symbols-variation-settings: 'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24;
}
```

### Importing module

#### Eager loading

```ts
import { NgModule } from '@angular/core';
import { GsaFormModule } from 'reactome-table';

@NgModule({
  imports: [
    GsaFormModule.forRoot({
      apiRoot: environment.ApiRoot, // Needs proxy to access API
      apiSecretRoot: environment.ApiSecretRoot, // Needs proxy to access API
      server: environment.server as 'dev' | 'production',
    }),
  ],
})
export class AppModule {}
```

#### Lazy loading

```ts
import { RouterModule, Routes } from '@angular/router';
import { NgModule } from '@angular/core';
import { environment } from '../environments/environment';

export const routes: Routes = [
  {
    path: 'form',
    loadChildren: () =>
      import('reactome-table').then((m) =>
        m.GsaFormModule.forChild({
          apiRoot: environment.ApiRoot, // Needs proxy to access API
          apiSecretRoot: environment.ApiSecretRoot, // Needs proxy to access API
          server: environment.server as 'dev' | 'production',
        })
      ),
  },
];

@NgModule({
  imports: [RouterModule.forRoot(routes)],
  exports: [RouterModule],
})
export class RoutingModule {}
```

### Main component

The main component is `<gsa-form>`.

#### On a phone

The form does not decide for itself when it is on a phone: the host says so,
as it decides for the rest of its page.

```html
<gsa-form [phone]="isPhone()" (closeForm)="close()" />
```

With `phone` true, each step is the width of the form, the steps' names sit
under their numbers, and Previous, Close and Next are a footer sticky to the
bottom of whatever scrolls the form, in place of the round buttons either
side. The form is then as tall as its content and no longer scrolls inside
each step: the host scrolls it. Close emits `closeForm`.

### Tour

If gsa-tour is available in the URL at instantiation time, then a tour will be started automatically.

It can also be started from the component, `startTour()` (from its first step, `canStartTour()`), which readies
its steps for the layout the form is in (a phone's footer, see above), or after having been instantiated by using
the `TourUtilsService`, which keeps the steps as they are

```ts
import {Inject} from "@angular/core";
import {TourUtilsService} from "reactome-table";

@Inject(TourUtilsService)
const tourService: TourUtilsService;

tourService.start()
```
