import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { PageNotFoundComponent } from './page-not-found.component';

// These specs compile components without the CLI (vitest.config.ts): the
// template is read here, and the signal input marked as the CLI's transform
// marks it (see state-message.component.spec.ts).
const template = readFileSync(join(import.meta.dirname, 'page-not-found.component.html'), 'utf8');
const mark: unknown = Input({ alias: 'path', required: false, isSignal: true });
if (typeof mark !== 'function') throw new Error('Input() gave no decorator');
Reflect.apply(mark, undefined, [PageNotFoundComponent.prototype, 'path']);

function render(path: string) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  TestBed.overrideComponent(PageNotFoundComponent, {
    set: { template, templateUrl: undefined, styleUrl: undefined, styleUrls: [] },
  });
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(PageNotFoundComponent);
  fixture.componentRef.setInput('path', path);
  fixture.detectChanges();
  const native: unknown = fixture.nativeElement;
  if (!(native instanceof HTMLElement)) throw new Error('nothing rendered');
  const box = native.querySelector('input[type="search"]');
  const form = native.querySelector('form');
  if (!(box instanceof HTMLInputElement) || !form) throw new Error('no search box');
  return { element: native, box, form, navigate };
}

describe('the not-found page', () => {
  it("fills its search box with the address's words, under a label", () => {
    const { element, box } = render('documentation/old-guide.html');
    expect(box.value).toBe('documentation old guide');
    expect(element.querySelector(`label[for="${box.id}"]`)?.textContent.trim()).toBe(
      'Search Reactome'
    );
  });

  it('searches the site for what the box holds when sent', () => {
    const { box, form, navigate } = render('no-such-page');
    box.value = 'cell cycle';
    box.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(navigate).toHaveBeenCalledWith(['/content/query'], { queryParams: { q: 'cell cycle' } });
  });

  it('names no address, and links to no copy of one, on the /404 route', () => {
    const { element, box } = render('');
    expect(box.value).toBe('');
    expect(element.textContent).toContain("The page you asked for isn't on this site.");
    expect(element.querySelector('.legacy-link')).toBeNull();
  });
});
