import { Component, inject } from '@angular/core';
import { TourService, TourStepTemplateComponent } from 'ngx-ui-tour-md-menu';
import { HeightService } from '../services/height.service';
import { GSA_TOUR_DEFAULTS, TourUtilsService } from '../services/tour-utils.service';
import { phoneSteps, STEPS } from './tour-steps';
import {
  MatCard,
  MatCardHeader,
  MatCardTitle,
  MatCardContent,
  MatCardActions,
} from '@angular/material/card';
import { MatIcon } from '@angular/material/icon';
import { MatIconButton, MatButton } from '@angular/material/button';
import { MatTooltip } from '@angular/material/tooltip';
import { AsyncPipe } from '@angular/common';

@Component({
  selector: 'gsa-tour',
  templateUrl: './tour.component.html',
  styleUrls: ['./tour.component.scss'],
  imports: [
    TourStepTemplateComponent,
    MatCard,
    MatCardHeader,
    MatCardTitle,
    MatIcon,
    MatIconButton,
    MatCardContent,
    MatCardActions,
    MatButton,
    MatTooltip,
    AsyncPipe,
  ],
})
export class TourComponent {
  tourService = inject(TourService);
  tour = inject(TourUtilsService);
  height = inject(HeightService);

  constructor() {
    this.prepare(false);
  }

  /** Readies the steps for the form's layout, before the tour starts. */
  prepare(phone: boolean) {
    this.tourService.initialize(phone ? phoneSteps(STEPS) : STEPS, GSA_TOUR_DEFAULTS);
  }
}
