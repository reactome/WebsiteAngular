/**
 * The phone signals (spec 034, research R1 and R4), read live: a phone turned
 * or a window resized changes them, and the viewport's layout with them.
 *
 * jsdom has no `matchMedia`, so a small one stands in: it answers the two kinds
 * of query these signals ask, `(max-width: Npx)` and `(pointer: coarse)`, and
 * the two joined by `and`, for
 * a window whose width and pointer the test sets, and tells each query's
 * listeners when its answer changes, as a browser does.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followPhone } from '../../viewport/layout';
import {
  COARSE_POINTER_QUERY,
  PHONE_CONTROLS_QUERY,
  PHONE_QUERY,
  PHONE_WIDTH_PX,
  PhoneService,
} from './phone';

type Listener = (this: MediaQueryList, event: MediaQueryListEvent) => unknown;

class FakeChange extends Event implements MediaQueryListEvent {
  constructor(
    readonly matches: boolean,
    readonly media: string
  ) {
    super('change');
  }
}

class FakeQuery extends EventTarget implements MediaQueryList {
  onchange: Listener | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(
    readonly media: string,
    public matches: boolean
  ) {
    super();
  }

  // The deprecated pair is what BreakpointObserver listens with.
  addListener(listener: Listener | null) {
    if (listener) this.listeners.add(listener);
  }

  removeListener(listener: Listener | null) {
    if (listener) this.listeners.delete(listener);
  }

  change(matches: boolean) {
    this.matches = matches;
    const event = new FakeChange(matches, this.media);
    for (const listener of this.listeners) listener.call(this, event);
    this.dispatchEvent(event);
  }
}

class FakeWindow {
  private readonly queries: FakeQuery[] = [];

  constructor(
    private width: number,
    private coarse = false
  ) {}

  private answer(media: string): boolean {
    const both = media.split(' and ');
    if (both.length > 1) return both.every((part) => this.answer(part));
    const maxWidth = /^\(max-width: (\d+)px\)$/.exec(media);
    if (maxWidth) return this.width <= Number(maxWidth[1]);
    if (media === '(pointer: coarse)') return this.coarse;
    throw new Error(`The fake matchMedia does not answer ${media}`);
  }

  readonly matchMedia = (media: string): MediaQueryList => {
    const query = new FakeQuery(media, this.answer(media));
    this.queries.push(query);
    return query;
  };

  private settle() {
    for (const query of this.queries) {
      const matches = this.answer(query.media);
      if (matches !== query.matches) query.change(matches);
    }
  }

  resize(width: number) {
    this.width = width;
    this.settle();
  }

  point(coarse: boolean) {
    this.coarse = coarse;
    this.settle();
  }
}

/** BreakpointObserver debounces every answer after the first by a macrotask. */
const changes = () => new Promise((resolve) => setTimeout(resolve, 0));

let fake: FakeWindow;
const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function start(width: number, coarse = false): PhoneService {
  fake = new FakeWindow(width, coarse);
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: fake.matchMedia });
  TestBed.configureTestingModule({});
  return TestBed.inject(PhoneService);
}

beforeEach(() => TestBed.resetTestingModule());

afterEach(() => {
  TestBed.resetTestingModule();
  if (original) Object.defineProperty(window, 'matchMedia', original);
  else Reflect.deleteProperty(window, 'matchMedia');
});

describe('isPhone', () => {
  it('asks for a viewport 700 pixels wide or narrower', () => {
    expect(PHONE_QUERY).toBe('(max-width: 700px)');
  });

  it('starts with the width the page opens at', () => {
    expect(start(390).isPhone()).toBe(true);
    TestBed.resetTestingModule();
    expect(start(1024).isPhone()).toBe(false);
    TestBed.resetTestingModule();
    expect(start(PHONE_WIDTH_PX).isPhone()).toBe(true);
    TestBed.resetTestingModule();
    expect(start(PHONE_WIDTH_PX + 1).isPhone()).toBe(false);
  });

  it('follows a resize from 1024 to 390 pixels and back', async () => {
    const phone = start(1024);
    expect(phone.isPhone()).toBe(false);
    fake.resize(390);
    await changes();
    expect(phone.isPhone()).toBe(true);
    fake.resize(1024);
    await changes();
    expect(phone.isPhone()).toBe(false);
  });

  it('is false where there is no matchMedia, as in a server render', () => {
    Reflect.deleteProperty(window, 'matchMedia');
    TestBed.configureTestingModule({});
    const phone = TestBed.inject(PhoneService);
    expect(phone.isPhone()).toBe(false);
    expect(phone.pointerCoarse()).toBe(false);
  });
});

describe('pointerCoarse', () => {
  it('asks how the primary pointer points, not any pointer', () => {
    expect(COARSE_POINTER_QUERY).toBe('(pointer: coarse)');
  });

  it('starts with the pointer and follows a change of it, whatever the width', async () => {
    const phone = start(1024, true);
    expect(phone.pointerCoarse()).toBe(true);
    expect(phone.isPhone()).toBe(false);
    fake.point(false);
    await changes();
    expect(phone.pointerCoarse()).toBe(false);
  });
});

describe('phoneControls', () => {
  it("asks for a phone's width and a finger, both", () => {
    expect(PHONE_CONTROLS_QUERY).toBe('(max-width: 700px) and (pointer: coarse)');
  });

  it('is a narrow window with a finger, not a narrow one with a mouse or a wide one with a finger', () => {
    expect(start(390, true).phoneControls()).toBe(true);
    TestBed.resetTestingModule();
    const mouse = start(390, false);
    expect(mouse.phoneControls()).toBe(false);
    expect(mouse.isPhone()).toBe(true);
    TestBed.resetTestingModule();
    expect(start(1024, true).phoneControls()).toBe(false);
  });

  it('follows a change of pointer and of width', async () => {
    const phone = start(390, false);
    expect(phone.phoneControls()).toBe(false);
    fake.point(true);
    await changes();
    expect(phone.phoneControls()).toBe(true);
    fake.resize(1024);
    await changes();
    expect(phone.phoneControls()).toBe(false);
  });

  it('is what the stylesheet asks of phone-controls', () => {
    const scss = readFileSync(join(__dirname, '../../diagram/_controls.scss'), 'utf8');
    expect(scss).toContain('@media (max-width: phone.$phone-width) and (pointer: coarse)');
  });
});

describe("the viewport's layout, following isPhone", () => {
  it('starts as before: the hierarchy hidden and wide on a phone, shown and narrow otherwise', () => {
    const phoneLayout = followPhone(start(390).isPhone);
    expect(phoneLayout.panels()).toEqual({ hierarchy: false, details: true });
    expect(phoneLayout.hierarchyShare()).toBe(85);
    TestBed.resetTestingModule();
    const desktopLayout = followPhone(start(1024).isPhone);
    expect(desktopLayout.panels()).toEqual({ hierarchy: true, details: true });
    expect(desktopLayout.hierarchyShare()).toBe(20);
  });

  it('changes when the window is resized from 1024 to 390 pixels', async () => {
    const layout = followPhone(start(1024).isPhone);
    expect(layout.panels().hierarchy).toBe(true);
    fake.resize(390);
    await changes();
    expect(layout.panels().hierarchy).toBe(false);
    expect(layout.hierarchyShare()).toBe(85);
  });

  it("keeps the reader's details panel and puts a dragged width back when the width crosses", async () => {
    const layout = followPhone(start(1024).isPhone);
    layout.panels.update((panels) => ({ ...panels, details: false }));
    layout.hierarchyShare.set(40);
    fake.resize(390);
    await changes();
    expect(layout.panels()).toEqual({ hierarchy: false, details: false });
    expect(layout.hierarchyShare()).toBe(85);
    // A resize within a phone's width changes nothing the reader chose.
    layout.panels.update((panels) => ({ ...panels, hierarchy: true }));
    fake.resize(360);
    await changes();
    expect(layout.panels()).toEqual({ hierarchy: true, details: false });
  });
});

const ROOT = join(__dirname, '../../../../../..');

/**
 * Every stylesheet, template and module of the site and its libraries, as paths
 * from the repository's root; not specs, which may spell the query out to
 * check it.
 */
function sources(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path);
      return /\.(s?css|html|ts)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')
        ? [path]
        : [];
    });
  return [...walk('projects'), ...walk('src')];
}

describe('the one phone width', () => {
  it('is the stylesheets’ $phone-width too', () => {
    const scss = readFileSync(join(__dirname, '_phone.scss'), 'utf8');
    expect(scss).toMatch(new RegExp(`^\\$phone-width: ${PHONE_WIDTH_PX}px;$`, 'm'));
  });

  it('is written once: a phone query asks for $phone-width or PHONE_QUERY, not the number', () => {
    // `(max-width: 700px)` or `(width <= 700px)`, in a stylesheet, a template
    // or a matchMedia call; a max-width property of 700px is not a query.
    const literal = new RegExp(`\\(\\s*(max-width:|width\\s*<=?)\\s*${PHONE_WIDTH_PX}px\\s*\\)`);
    const offenders = sources().filter(
      (path) =>
        !path.endsWith(join('shared', 'phone', 'phone.ts')) &&
        literal.test(readFileSync(join(ROOT, path), 'utf8'))
    );
    expect(offenders).toEqual([]);
  });

  it('is what the viewport follows, live, and it reads no matchMedia of its own', () => {
    const viewport = readFileSync(
      join(ROOT, 'projects/pathway-browser/src/app/viewport/viewport.component.ts'),
      'utf8'
    );
    expect(viewport).toContain('followPhone(this.isPhone)');
    expect(viewport).toContain('inject(PhoneService).isPhone');
    expect(viewport).not.toContain('matchMedia');
  });
});
