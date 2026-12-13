import { IconEntry } from '../../../../model/icon.model';
import { Component, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { PageLayoutComponent } from '../../../page-layout/page-layout.component';
import { TileComponent } from '../../../reactome-components/tile/tile.component';
import { IconService } from '../../../../services/icon.service';
import { classifyFailure, type FailureClass } from '../../../../utils/failure';
import { StateMessageComponent } from '../../../shared/state-message/state-message.component';

@Component({
  selector: 'app-icon-detail',
  standalone: true,
  imports: [
    PageLayoutComponent,
    TileComponent,
    MatProgressSpinner,
    RouterLink,
    StateMessageComponent,
  ],
  templateUrl: './icon-detail.component.html',
  styleUrl: './icon-detail.component.scss',
})
export class IconDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private iconService = inject(IconService);

  readonly icon = signal<IconEntry | null>(null);
  readonly loading = signal(true);
  /** Why there is no icon to show: none with this id, or a service that failed to say. */
  readonly failure = signal<FailureClass | undefined>(undefined);
  readonly id = signal('');

  ngOnInit() {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.loading.set(false);
      this.failure.set('not-found');
      return;
    }
    this.id.set(id);
    this.load();
  }

  /** Asks for the icon; "Try again" asks again in place. */
  load() {
    this.loading.set(true);
    this.failure.set(undefined);
    this.iconService.getIcon(this.id()).subscribe({
      next: (data) => {
        this.icon.set(data);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.failure.set(classifyFailure(error));
        this.loading.set(false);
      },
    });
  }

  /** The icon's SVG, null until the release it belongs to is known. */
  getSvgUrl(): string | null {
    const stId = this.icon()?.stId;
    return stId ? this.iconService.iconUrl(stId) : null;
  }

  getPngUrl(): string | null {
    const stId = this.icon()?.stId;
    return stId ? this.iconService.pngUrl(stId) : null;
  }

  getUniProtReferences(): string[] {
    const refs = this.icon()?.iconReferences ?? [];
    return refs.filter((r) => !r.includes(':'));
  }
}
