/**
 * A row dialog's `onCloseAutoFocus` when the action can take the row away (End session, Remove trust): the dialog
 * gives focus back to the row's menu button (ConfirmActionDialog returns it to its opener); once that button is gone
 * (the row, or the whole table of an emptied section), focus goes to the section's `heading` (an h2 by its text)
 * instead of dropping to the page body. The row usually goes only after the list refetches, so the button that has
 * focus is followed until it leaves the page, or until focus moves somewhere else (then nothing is done).
 */
export function focusHeadingIfLost(heading: string) {
  const toHeading = () => {
    const h2 = [...document.querySelectorAll<HTMLElement>("h2")].find((h) => h.textContent === heading);
    if (!h2) return;
    h2.tabIndex = -1;
    h2.focus();
  };
  // The dialog focuses its opener right after this handler; look once that has happened.
  return () => requestAnimationFrame(() => {
    const now = document.activeElement;
    if (!now || now === document.body || !now.isConnected) { toHeading(); return; }
    // ponytail: a 10 s watch, the backend client's own limit; a slower refetch leaves focus as the browser puts it.
    const watch = new MutationObserver(() => {
      if (now.isConnected) return;
      stop();
      if (!document.activeElement || document.activeElement === document.body) toHeading();
    });
    const timer = setTimeout(() => stop(), 10_000);
    const stop = () => { watch.disconnect(); clearTimeout(timer); document.removeEventListener("focusin", moved); };
    const moved = (e: FocusEvent) => { if (e.target !== now) stop(); };
    watch.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", moved);
  });
}
