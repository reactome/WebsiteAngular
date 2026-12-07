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
  private readonly phones = inject(PhoneService);
  /**
   * Whether the reader points with a finger, live (spec 034, FR-008): the tab
   * gives touch words then, and the mouse words otherwise. By the pointer, not
   * the width, so a wide touch screen gets touch words too.
   */
  readonly touch = this.phones.pointerCoarse;
  /**
   * Whether the viewport is a phone's, with the drawer and the top bar's menu
   * (spec 034, FR-009): a sentence naming them names them only where they are.
   */
  readonly phone = this.phones.isPhone;
  /**
   * Whether the views have the phone's controls, the Fit button among them
   * (spec 034, FR-021): a phone's width and a finger. "Fit resets the view"
   * only where Fit is (FR-009).
   */
  readonly phoneControls = this.phones.phoneControls;
}
