import { effect, Injectable, signal } from '@angular/core';

@Injectable({
  providedIn: 'root',
})
export class DarkService {
  private _body: HTMLBodyElement | null;

  public readonly isDark = signal(false);

  constructor() {
    this._body = document.querySelector('body');

    effect(() => {
      const value = this.isDark();
      try {
        localStorage.setItem('is-dark', JSON.stringify(value));
      } catch {
        // Storage refused (blocked or full): the theme holds for this page only.
      }
      if (value) this._body?.classList.add('dark');
      else this._body?.classList.remove('dark');
    });

    // Update theme if other tabs are changing it
    // window.addEventListener('storage', (e) => {
    //   if (e.key === 'is-dark') this.isDark = JSON.parse(e.newValue || 'false');
    // });

    let localValue: string | null = null;
    try {
      localValue = localStorage.getItem('is-dark');
    } catch {
      // Storage refused: the reader's system preference decides, below.
    }
    if (localValue) this.isDark.set(JSON.parse(localValue) === true);
    else if (window.matchMedia('(prefers-color-scheme)').media !== 'not all') {
      this.isDark.set(window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
  }
}
