import { linkedSignal, type Signal, type WritableSignal } from '@angular/core';

/**
 * The top bar's Layout and Tour controls, as reactome.org's browser has them.
 *
 * The rules are the former browser's (pwp-browser `DesktopAppDisplay`), so a
 * reader moving between the two finds the same behaviour: each panel toggles on
 * its own, and the centre control expands the view by hiding both panels, or
 * brings both back once neither is showing. Not kept across a reload, which is
 * also as before -- the former browser remembered sizes dragged with the
 * dividers, not these toggles.
 */
export interface PanelLayout {
  hierarchy: boolean;
  details: boolean;
}

export type LayoutControl = keyof PanelLayout | 'centre';

export const ALL_PANELS: Readonly<PanelLayout> = { hierarchy: true, details: true };

export function togglePanels(layout: PanelLayout, control: LayoutControl): PanelLayout {
  if (control === 'centre') {
    const anyShowing = layout.hierarchy || layout.details;
    return { hierarchy: !anyShowing, details: !anyShowing };
  }
  return { ...layout, [control]: !layout[control] };
}

/**
 * The tour video the Tour dialog plays, embedded in YouTube's privacy-enhanced
 * mode so nothing is stored until the reader plays it; the Tour button shows
 * only while there is one. None for now (#446): the former browser's video
 * (https://www.youtube-nocookie.com/embed/rDXvQcBl3Y0) shows the old website,
 * so it is not offered until a tutorial of this one is made. Set its embed
 * address here, from www.youtube-nocookie.com, to bring the button back.
 */
export const TOUR_VIDEO_URL: string | undefined = undefined;

/**
 * The two dividers that size the panels, as the keyboard moves them (the
 * WAI-ARIA window splitter pattern). A divider's value is the share, in
 * percent, of the panel it resizes: the hierarchy's of the width, beside it,
 * and the details panel's of the height, below.
 */
export interface DividerRange {
  min: number;
  max: number;
}

/** How far one press of an arrow key moves a divider, and with Shift held. */
export const DIVIDER_STEP = 2;
export const DIVIDER_SHIFT_STEP = 10;

/**
 * Where a key moves a divider to, or undefined for a key it ignores.
 *
 * `orientation` is the divider's own, as aria-orientation has it: the one
 * beside the hierarchy is a vertical line moved by Left and Right, the one
 * above the details panel a horizontal line moved by Up and Down. `panel` says
 * which side of the line the resized panel lies on, so the arrow pointing away
 * from it grows it: Right widens the hierarchy, on the left; Up heightens the
 * details panel, below. Home and End take it to its smallest and largest.
 */
export function dividerKeyTarget(
  key: string,
  shift: boolean,
  value: number,
  range: DividerRange,
  orientation: 'vertical' | 'horizontal',
  panel: 'before' | 'after'
): number | undefined {
  const [back, forward] =
    orientation === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  const step = shift ? DIVIDER_SHIFT_STEP : DIVIDER_STEP;
  const grow = panel === 'before' ? forward : back;
  const shrink = panel === 'before' ? back : forward;
  let target: number;
  if (key === grow) target = value + step;
  else if (key === shrink) target = value - step;
  else if (key === 'Home') target = range.min;
  else if (key === 'End') target = range.max;
  else return undefined;
  return Math.min(range.max, Math.max(range.min, target));
}

/** The hierarchy's share of the width before any drag: most of a phone's. */
export function defaultHierarchyShare(narrow: boolean): number {
  return narrow ? 85 : 20;
}

/**
 * The panels a width starts with: on a phone the diagram first, the hierarchy
 * opened from the Layout menu. When the width crosses the phone's (a phone
 * turned, a window resized), the hierarchy takes the new width's default and
 * the details panel stays as the reader left it.
 */
function panelsFor(phone: boolean, previous?: PanelLayout): PanelLayout {
  return { ...(previous ?? ALL_PANELS), hierarchy: !phone };
}

/**
 * The layout that follows the phone signal (`PhoneService.isPhone`): which
 * panels show and the hierarchy's share of the width, each settable by the
 * reader and each put back to the new width's default when it crosses a
 * phone's.
 */
export function followPhone(isPhone: Signal<boolean>): {
  panels: WritableSignal<PanelLayout>;
  hierarchyShare: WritableSignal<number>;
} {
  return {
    panels: linkedSignal<boolean, PanelLayout>({
      source: isPhone,
      computation: (phone, previous) => panelsFor(phone, previous?.value),
    }),
    hierarchyShare: linkedSignal(() => defaultHierarchyShare(isPhone())),
  };
}

/** The details panel's share of the height before any drag. */
export const DEFAULT_DETAIL_SHARE = 20;
/** The details panel's share of the height when an analysis's results come in. */
export const ANALYSIS_DETAIL_SHARE = 45;

/**
 * The details panel's share a reset puts it back to: what it would have had
 * undragged, which is more once there are analysis results to read.
 */
export function defaultDetailShare(hasAnalysisResult: boolean): number {
  return hasAnalysisResult ? ANALYSIS_DETAIL_SHARE : DEFAULT_DETAIL_SHARE;
}
