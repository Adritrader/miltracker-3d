/**
 * useDialog — keyboard behaviour for modal dialogs.
 *
 *  - Escape closes the TOP-most open dialog only (a stack, so a login modal opened
 *    over the pricing modal does not close both), and does not reach the app-wide
 *    Escape handler (which would also close the entity card behind it);
 *  - Tab / Shift+Tab stay inside the dialog (focus trap);
 *  - focus moves into the dialog when it opens and returns to the element that
 *    opened it when it closes.
 *
 * Usage:
 *   const ref = useDialog(onClose);
 *   <div ref={ref} role="dialog" aria-modal="true" aria-label="…" tabIndex={-1}>…</div>
 */
import { useEffect, useRef } from 'react';

const stack = [];   // refs of open dialogs, last = top-most

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(node) {
  return [...node.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
}

export function useDialog(onClose, { open = true } = {}) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const node = ref.current;
    if (!node) return undefined;
    const opener = document.activeElement;
    stack.push(ref);

    // Focus the first control (or the dialog itself) without scrolling the page
    const first = focusables(node)[0];
    (first || node).focus?.({ preventScroll: true });

    const onKey = (e) => {
      if (stack[stack.length - 1] !== ref) return;   // not the top-most dialog
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables(node);
      if (list.length === 0) { e.preventDefault(); return; }
      const firstEl = list[0];
      const lastEl = list[list.length - 1];
      if (!node.contains(document.activeElement)) {
        e.preventDefault();
        firstEl.focus();
      } else if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    // Capture phase on document: runs before the app's window-level Escape handler
    document.addEventListener('keydown', onKey, true);

    return () => {
      document.removeEventListener('keydown', onKey, true);
      const i = stack.lastIndexOf(ref);
      if (i >= 0) stack.splice(i, 1);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open]);

  return ref;
}
