import { type Locator } from '@playwright/test';

/**
 * The WCAG contrast ratio of an element's text against the first solid
 * background behind it (its own or an ancestor's), with any translucent
 * backgrounds between laid over it (a chip's tint), and the element's own
 * opacity and its ancestors' applied to the text, as a reader sees it.
 *
 * Colours mixed in CSS (`color-mix`) compute to `color(srgb r g b / a)`, with
 * channels from 0 to 1; they are read as such.
 */
export function contrast(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const rgba = (value: string): number[] => {
      const parts = (value.match(/[\d.]+/g) ?? []).map(Number);
      if (!value.startsWith('color(')) return parts;
      return [...parts.slice(0, 3).map((c) => c * 255), ...parts.slice(3)];
    };
    const luminance = ([r, g, b]: number[]) => {
      const channel = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r ?? 0) + 0.7152 * channel(g ?? 0) + 0.0722 * channel(b ?? 0);
    };
    const over = (top: number[], alpha: number, under: number[]) =>
      [0, 1, 2].map((i) => (top[i] ?? 0) * alpha + (under[i] ?? 0) * (1 - alpha));
    let back: number[] = [255, 255, 255];
    const tints: number[][] = [];
    for (let e: Element | null = element; e; e = e.parentElement) {
      const parts = rgba(getComputedStyle(e).backgroundColor);
      if (parts.length < 3) continue;
      const alpha = parts[3] ?? 1;
      if (alpha >= 0.99) {
        back = parts;
        break;
      }
      if (alpha > 0) tints.push(parts);
    }
    for (const tint of tints.reverse()) back = over(tint, tint[3] ?? 1, back);
    let alpha = 1;
    for (let e: Element | null = element; e; e = e.parentElement) {
      alpha *= Number(getComputedStyle(e).opacity);
    }
    const ink = rgba(getComputedStyle(element).color);
    alpha *= ink[3] ?? 1;
    const seen = over(ink, alpha, back);
    const [a, b] = [luminance(seen), luminance(back)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}
