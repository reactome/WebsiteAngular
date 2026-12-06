import { Component, inject } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { UrlStateService } from '../../../services/url-state.service';
import { EhldService } from '../../../services/ehld.service';
import { InteractorService } from '../../../interactors/services/interactor.service';
import { PhoneService } from '../../../shared/phone/phone';

@Component({
  selector: 'cr-info-tab',
  imports: [MatIcon],
  templateUrl: './info-tab.component.html',
  styleUrl: './info-tab.component.scss',
})
export class InfoTabComponent {
  state = inject(UrlStateService);
  ehld = inject(EhldService);
  interactor = inject(InteractorService);
  /**
   * Whether the reader points with a finger, live (spec 034, FR-008): the tab
   * gives touch words then, and the mouse words otherwise. By the pointer, not
   * the width, so a wide touch screen gets touch words too.
   */
  readonly touch = inject(PhoneService).pointerCoarse;
}
