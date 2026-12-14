import {
  ChangeDetectorRef,
  Component,
  computed,
  inject,
  viewChild,
  AfterViewInit,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { CommonModule, NgOptimizedImage } from '@angular/common';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { filter, map } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggle, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { FormsModule } from '@angular/forms';
import { NavOptionsService } from '../../services/nav-options.service';
import { NavLink, NavOption, linkPath, linkQueryParams } from '../../types/link';
import { DarkService } from '../../../../pathway-browser/src/app/services/dark.service';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PhoneService } from '../../../../pathway-browser/src/app/shared/phone/phone';
import { SearchBarComponent } from '../search/search-bar/search-bar.component';
import { showsHeaderSearch } from './header-search';

@Component({
  standalone: true,
  selector: 'app-navigation-bar',
  host: {
    '(window:resize)': 'onResize()',
  },
  imports: [
    NgOptimizedImage,
    CommonModule,
    RouterModule,
    MatIconModule,
    MatSlideToggleModule,
    FormsModule,
    MatTooltipModule,
    SearchBarComponent,
  ],
  templateUrl: './navigation-bar.component.html',
  styleUrl: './navigation-bar.component.scss',
})
export class NavigationBarComponent implements AfterViewInit {
  // Width below which the full nav row no longer fits (logo + 6 dropdowns
  // + dark toggle ~= 1050px) and we collapse to the hamburger menu. Keep
  // this value in sync with the @media queries in navigation-bar.component.scss.
  readonly hamburgerBreakpoint = 1100;
  windowWidth: number = window.innerWidth;
  readonly navOptions = inject(NavOptionsService).navOptions;
  activeDropdown: string | null = null;
  activeHamburgerMenu: boolean = false;
  readonly linkPath = linkPath;
  readonly linkQueryParams = linkQueryParams;
  public dark: DarkService = inject(DarkService);
  readonly darkToggle = viewChild<MatSlideToggle>('darkToggle');

  private readonly router = inject(Router);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly isPhone = inject(PhoneService).isPhone;
  /** The address of the page on show, as the router has it after redirects. */
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects)
    ),
    { initialValue: this.router.url }
  );
  /**
   * The search bar between the logo and the menu button: on a phone, on every
   * page but Home and the search page, which have one of their own (spec 034,
   * FR-010). The logo gives way to its mark beside it.
   */
  readonly headerSearch = computed(() => this.isPhone() && showsHeaderSearch(this.url()));

  sun =
    'M8 12C8 10.8887 8.389 9.94434 9.167 9.167C9.94433 8.389 10.8887 8 12 8C13.1113 8 14.0557 8.389 14.833 9.167C15.611 9.94433 16 10.8887 16 12C16 13.1113 15.611 14.0557 14.833 14.833C14.0557 15.611 13.1113 16 12 16C10.8887 16 9.94434 15.611 9.167 14.833C8.389 14.0557 8 13.1113 8 12ZM11.25 3.75C11.25 3.542 11.323 3.365 11.469 3.219C11.615 3.073 11.792 3 12 3C12.208 3 12.385 3.073 12.531 3.219C12.677 3.365 12.75 3.542 12.75 3.75L12.75 5.75C12.75 5.958 12.677 6.135 12.531 6.281C12.385 6.427 12.208 6.5 12 6.5C11.792 6.5 11.615 6.427 11.469 6.281C11.323 6.135 11.25 5.958 11.25 5.75L11.25 3.75ZM11.25 18.25C11.25 18.042 11.323 17.865 11.469 17.719C11.615 17.573 11.792 17.5 12 17.5C12.208 17.5 12.385 17.573 12.531 17.719C12.677 17.865 12.75 18.042 12.75 18.25L12.75 20.25C12.75 20.458 12.677 20.635 12.531 20.781C12.385 20.927 12.208 21 12 21C11.792 21 11.615 20.927 11.469 20.781C11.323 20.635 11.25 20.458 11.25 20.25L11.25 18.25ZM17.5 12C17.5 11.792 17.573 11.615 17.719 11.469C17.865 11.323 18.042 11.25 18.25 11.25L20.25 11.25C20.458 11.25 20.635 11.323 20.781 11.469C20.927 11.615 21 11.792 21 12C21 12.208 20.927 12.385 20.781 12.531C20.635 12.677 20.458 12.75 20.25 12.75L18.25 12.75C18.042 12.75 17.865 12.677 17.719 12.531C17.573 12.385 17.5 12.208 17.5 12ZM3 12C3 11.792 3.073 11.615 3.219 11.469C3.365 11.323 3.542 11.25 3.75 11.25L5.75 11.25C5.958 11.25 6.135 11.323 6.281 11.469C6.427 11.615 6.5 11.792 6.5 12C6.5 12.208 6.427 12.385 6.281 12.531C6.135 12.677 5.958 12.75 5.75 12.75L3.75 12.75C3.542 12.75 3.365 12.677 3.219 12.531C3.073 12.385 3 12.208 3 12ZM15.896 7.042L16.958 6C17.0973 5.84733 17.2677 5.771 17.469 5.771C17.6703 5.771 17.8473 5.84733 18 6C18.1527 6.13867 18.229 6.31233 18.229 6.521C18.229 6.729 18.1527 6.90267 18 7.042L16.958 8.104C16.8053 8.25667 16.6283 8.333 16.427 8.333C16.2257 8.333 16.0487 8.25667 15.896 8.104C15.7433 7.96533 15.667 7.79167 15.667 7.583C15.667 7.375 15.7433 7.19467 15.896 7.042ZM6 16.958L7.042 15.896C7.19467 15.7433 7.37167 15.667 7.573 15.667C7.77434 15.667 7.95134 15.7433 8.104 15.896C8.25667 16.0347 8.333 16.2083 8.333 16.417C8.333 16.625 8.25667 16.8053 8.104 16.958L7.042 18C6.90267 18.1527 6.73234 18.229 6.531 18.229C6.32967 18.229 6.15267 18.1527 6 18C5.84734 17.8473 5.771 17.6737 5.771 17.479C5.771 17.285 5.84734 17.1113 6 16.958ZM15.896 15.896C16.0347 15.7433 16.2083 15.667 16.417 15.667C16.625 15.667 16.8053 15.7433 16.958 15.896L18 16.958C18.1527 17.1113 18.2257 17.285 18.219 17.479C18.2117 17.6737 18.1387 17.8473 18 18C17.8473 18.1527 17.6737 18.229 17.479 18.229C17.285 18.229 17.1113 18.1527 16.958 18L15.896 16.958C15.7433 16.8053 15.667 16.6283 15.667 16.427C15.667 16.2257 15.7433 16.0487 15.896 15.896ZM6 6C6.13867 5.84734 6.31233 5.771 6.521 5.771C6.729 5.771 6.90267 5.84734 7.042 6L8.104 7.042C8.24267 7.19467 8.312 7.37167 8.312 7.573C8.312 7.77434 8.24267 7.95134 8.104 8.104C7.95133 8.25667 7.77433 8.32967 7.573 8.323C7.37167 8.31567 7.19467 8.24267 7.042 8.104L6 7.042C5.84733 6.90267 5.771 6.73234 5.771 6.531C5.771 6.32967 5.84733 6.15267 6 6Z';
  moon =
    'M12.5 19.5001C10.4167 19.5001 8.646 18.7708 7.188 17.3121C5.72933 15.8541 5 14.0834 5 12.0001C5 10.1254 5.57633 8.51775 6.729 7.17708C7.88167 5.83708 9.361 5.00042 11.167 4.66708C11.6943 4.56975 12.0797 4.66342 12.323 4.94808C12.5663 5.23275 12.549 5.63908 12.271 6.16708C12.1043 6.48642 11.9757 6.81975 11.885 7.16708C11.795 7.51442 11.75 7.87542 11.75 8.25008C11.75 9.50008 12.1873 10.5627 13.062 11.4381C13.9373 12.3127 15 12.7501 16.25 12.7501C16.6247 12.7501 16.9857 12.7051 17.333 12.6151C17.6803 12.5244 18.0137 12.3958 18.333 12.2291C18.875 11.9511 19.2883 11.9234 19.573 12.1461C19.8577 12.3681 19.9513 12.7431 19.854 13.2711C19.5487 15.0491 18.7327 16.5318 17.406 17.7191C16.08 18.9064 14.4447 19.5001 12.5 19.5001Z';

  constructor() {
    // Going to a page closes the menus: on a phone the open panel covered the
    // page the reader had just chosen.
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => {
        this.activeDropdown = null;
        this.activeHamburgerMenu = false;
      });
  }

  ngAfterViewInit(): void {
    setTimeout(() => {
      const toggle = this.darkToggle();
      if (toggle) {
        const onIcon = toggle._switchElement.nativeElement
          .querySelector('.mdc-switch__icon--on')
          ?.querySelector('path');
        const offIcon = toggle._switchElement.nativeElement
          .querySelector('.mdc-switch__icon--off')
          ?.querySelector('path');
        if (onIcon) onIcon.setAttribute('d', this.moon);
        if (offIcon) offIcon.setAttribute('d', this.sun);
      }
    }, 500);
  }

  toggleHamburgerMenu() {
    this.activeHamburgerMenu = !this.activeHamburgerMenu;
  }

  toggleDropdown(label: string) {
    this.activeDropdown = this.activeDropdown === label ? null : label;
  }

  showDropdown(label: string) {
    // In hamburger mode the dropdown is offset from its parent nav-item, so
    // hover between them briefly leaves the parent's bounding box and the
    // dropdown ping-pongs as the mouse moves over neighbouring items.
    // Restrict hover-to-open to wide layouts; click handles narrow mode.
    if (this.windowWidth <= this.hamburgerBreakpoint) return;
    const option = this.navOptions()[label];
    if (option?.dropdownLinks && Object.keys(option.dropdownLinks).length > 0) {
      this.activeDropdown = label;
    }
  }

  showHamburgerDropdown(_label: string) {
    this.activeHamburgerMenu = true;
  }

  hideDropdown() {
    // Symmetric with showDropdown: only auto-close on hover-out in wide
    // layouts. In hamburger mode the user explicitly closes via click.
    if (this.windowWidth <= this.hamburgerBreakpoint) return;
    this.activeDropdown = null;
  }

  /**
   * A submenu opens to the right where it fits, and to the left where it
   * would run off the screen; under one that opened left, its own submenus
   * keep going left rather than doubling back over it. Measured as it opens:
   * the third level under Docs ran off the right edge from the middle of the bar.
   * A closed submenu is not laid out (`display: none`), so it adds nothing to the
   * page's width; by this event the row's `:hover` or `:focus-within` has laid it
   * out, and its width is there to measure.
   */
  placeSubmenu(event: Event): void {
    const item = event.currentTarget;
    if (!(item instanceof HTMLElement)) return;
    const submenu = item.querySelector(':scope > .nested-dropdown-menu');
    if (!(submenu instanceof HTMLElement)) return;
    const underLeft = item.parentElement?.closest('.dropdown-item.flip') != null;
    const tooWide = item.getBoundingClientRect().right + submenu.offsetWidth > window.innerWidth;
    item.classList.toggle('flip', underLeft || tooWide);
  }

  closeDropdown() {
    this.activeDropdown = null;
  }

  // --- The menus from the keyboard (spec 038, T011) ---------------------------
  // A top link with a menu keeps Enter, which follows the link; the down arrow
  // or Space opens its menu at the first link, the arrows move through the menu,
  // Escape closes it with the focus back on the top link, and the focus leaving
  // the menu closes it. The menus opened on hover only, out of a keyboard's reach.

  openFromKeyboard(event: KeyboardEvent, label: string): void {
    if (event.key !== 'ArrowDown' && event.key !== ' ') return;
    if (!this.hasDropdownLinks(this.navOptions()[label]?.dropdownLinks)) return;
    const item =
      event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('.nav-item') : null;
    if (!item) return;
    event.preventDefault();
    this.activeDropdown = label;
    // Drawn now, so the menu is visible and its first link can take the focus.
    this.changeDetector.detectChanges();
    this.menuLinks(item)[0]?.focus();
  }

  moveInMenu(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const menu = event.currentTarget;
    if (!(menu instanceof HTMLElement)) return;
    const links = this.menuLinks(menu);
    const at = links.findIndex((link) => link === document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    links[(at + step + links.length) % links.length]?.focus();
  }

  closeFromKeyboard(event: Event, label: string): void {
    if (this.activeDropdown !== label) return;
    const item = event.currentTarget;
    if (!(item instanceof HTMLElement)) return;
    event.preventDefault();
    this.activeDropdown = null;
    item.querySelector<HTMLElement>(':scope > .nav-link-wrapper > .nav-link')?.focus();
  }

  closeOnFocusLeaving(event: FocusEvent, label: string): void {
    const item = event.currentTarget;
    if (!(item instanceof HTMLElement) || this.activeDropdown !== label) return;
    if (event.relatedTarget instanceof Node && item.contains(event.relatedTarget)) return;
    // In the hamburger menu a menu stays open until it is closed, as with a tap.
    if (this.windowWidth <= this.hamburgerBreakpoint) return;
    this.activeDropdown = null;
  }

  /**
   * Escape closes the phone's menu panel, with the focus back on its button,
   * once no section is left open (an open section closes first, and marks the
   * key as handled).
   */
  closeHamburgerFromKeyboard(event: Event): void {
    if (!this.activeHamburgerMenu || event.defaultPrevented) return;
    const nav = event.currentTarget;
    if (!(nav instanceof HTMLElement)) return;
    event.preventDefault();
    this.activeHamburgerMenu = false;
    this.activeDropdown = null;
    nav.querySelector<HTMLElement>('.menu-button')?.focus();
  }

  /** The menu's links a reader can see, in order: a submenu's once its row has the focus. */
  private menuLinks(within: Element): HTMLElement[] {
    return Array.from(within.querySelectorAll<HTMLElement>('a.dropdown-link')).filter((link) =>
      link.checkVisibility({ visibilityProperty: true })
    );
  }

  closeHamburgerMenu() {
    this.activeHamburgerMenu = false;
  }

  // Preserve original insertion order for keyvalue pipe
  preserveOrder = () => 0;

  asNavOption(value: unknown): NavOption | null {
    if (!value || typeof value !== 'object') {
      return null;
    }
    return value as NavOption;
  }

  asNavLink(value: unknown): NavLink | null {
    if (!value || typeof value !== 'object') {
      return null;
    }
    return value as NavLink;
  }

  hasDropdownLinks(links: Record<string, NavLink> | undefined): boolean {
    return !!links && Object.keys(links).length > 0;
  }

  onResize() {
    this.windowWidth = window.innerWidth;
  }
}
