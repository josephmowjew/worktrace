import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/**
 * Closes a popover or menu when the user presses anywhere outside of it.
 *
 * `pointerdown` (rather than `click`) is deliberate: the menu should be gone as
 * soon as the press lands, and a click that ends up outside must not be
 * swallowed by a still-open menu.
 *
 * Presses inside `container` are ignored, which lets a trigger button live in
 * the same wrapper as the menu it opens: the trigger handles its own toggle,
 * and dismissing on it would turn a "close" click into a toggle flicker.
 */
export function useDismissOnOutsideClick(
  container: RefObject<HTMLElement | null>,
  enabled: boolean,
  onOutside: () => void,
) {
  // Keep the latest callback without re-subscribing on every render.
  const onOutsideRef = useRef(onOutside);
  onOutsideRef.current = onOutside;

  useEffect(() => {
    if (!enabled) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (!container.current?.contains(target)) onOutsideRef.current();
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [container, enabled]);
}
