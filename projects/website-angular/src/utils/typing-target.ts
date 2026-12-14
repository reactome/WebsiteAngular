/**
 * Whether a key event's target is somewhere the reader is typing: a text box,
 * a text area, a list box or editable text. Escape there belongs to the box
 * (clearing it, closing its suggestions), not to the drawer the page has open.
 * A checkbox or a button is not typing: Escape on a filter still closes its
 * drawer.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  // By attribute rather than `isContentEditable`, which jsdom does not have.
  if (
    target.closest(
      '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
    )
  ) {
    return true;
  }
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return ![
      'checkbox',
      'radio',
      'button',
      'submit',
      'reset',
      'range',
      'color',
      'file',
      'image',
    ].includes(target.type);
  }
  return false;
}
