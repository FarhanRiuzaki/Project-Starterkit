/**
 * A row dialog's `onCloseAutoFocus` when the action can take the row away (End session, Remove trust): Radix gives focus
 * back to the row's menu button; once that button is gone (the row, or the whole table of an emptied section), focus
 * goes to the section's `heading` (an h2 by its text) instead of dropping to the page body.
 */
export function focusHeadingIfLost(heading: string) {
  // Radix focuses the trigger right after this handler; look once that has happened.
  return () => requestAnimationFrame(() => {
    const now = document.activeElement;
    if (now && now !== document.body && now.isConnected) return;
    const h2 = [...document.querySelectorAll<HTMLElement>("h2")].find((h) => h.textContent === heading);
    if (!h2) return;
    h2.tabIndex = -1;
    h2.focus();
  });
}
