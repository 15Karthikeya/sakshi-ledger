import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Keep the same readable message at the same viewport offset during reflow. */
export function useConversationScroll(ref: RefObject<HTMLDivElement>, following: boolean,
  setFollowing: (value: boolean) => void) {
  const follow = useRef(following);
  follow.current = following;
  const anchor = useRef<{ id: string; offset: number; top: number }>();
  const restoring = useRef(false);
  const frame = useRef<number>();
  function remember() {
    const el = ref.current;
    if (!el || !el.clientHeight) return;
    const top = el.getBoundingClientRect().top;
    const first = [...el.querySelectorAll<HTMLElement>("[data-message-id]")]
      .find(child => child.getBoundingClientRect().bottom > top);
    anchor.current = first ? { id: first.dataset.messageId!, offset: first.getBoundingClientRect().top - top, top: el.scrollTop }
      : { id: "", offset: 0, top: el.scrollTop };
  }
  function restore() {
    const el = ref.current;
    if (!el?.clientHeight) return;
    let target = el.scrollTop;
    if (follow.current) target = el.scrollHeight - el.clientHeight;
    else if (anchor.current) {
      const child = [...el.querySelectorAll<HTMLElement>("[data-message-id]")]
        .find(child => child.dataset.messageId === anchor.current!.id);
      target = child ? el.scrollTop + child.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.current.offset : anchor.current.top;
    }
    if (Math.abs(el.scrollTop - target) > 1) {
      restoring.current = true;
      el.scrollTop = target;
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => { restoring.current = false; remember(); });
    } else remember();
  }
  useLayoutEffect(restore);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(restore);
    const observed = new Set<Element>();
    const observe = () => {
      resize?.observe(el);
      for (const child of observed) if (child.parentElement !== el) { resize?.unobserve(child); observed.delete(child); }
      for (const child of el.children) if (!observed.has(child)) { resize?.observe(child); observed.add(child); }
    };
    const mutation = new MutationObserver(() => { observe(); restore(); });
    observe(); mutation.observe(el, { childList: true, subtree: true, characterData: true });
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", restore);
    return () => {
      resize?.disconnect(); mutation.disconnect(); viewport?.removeEventListener("resize", restore);
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    };
  }, [ref]);
  return () => {
    const el = ref.current;
    if (!el || restoring.current) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
    follow.current = nearBottom; setFollowing(nearBottom); remember();
  };
}
