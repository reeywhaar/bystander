import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";

/** Where a tab is drawn, as much of a DOMRect as placing another tab needs. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Where a dragged tab goes: past how many of the others the pointer is, in reading order.
 *
 * In reading order because the strip wraps. A tab on a row above the pointer is passed whatever
 * the pointer's x; one on the pointer's own row is passed once the pointer is beyond its middle;
 * one on a row below is not passed at all. The middle rather than the far edge, so a tab gives
 * way as soon as the dragged one is more over it than not.
 */
export function slotFor(x: number, y: number, others: Box[]): number {
  let slot = 0;
  for (const box of others) {
    if (y > box.bottom || (y >= box.top && x > (box.left + box.right) / 2)) {
      slot++;
    }
  }
  return slot;
}

/** `order` with `id` taken out and put back at `slot`. */
export function moveTo(order: string[], id: string, slot: number): string[] {
  const rest = order.filter((it) => it !== id);
  rest.splice(Math.max(0, Math.min(slot, rest.length)), 0, id);
  return rest;
}

const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((it, i) => it === b[i]);

/**
 * How far a mouse moves before a press is a drag rather than a click. A hand on a mouse is not
 * still, and a click that nudged a tab a pixel along would be a click that did nothing.
 */
const SLOP = 5;

/**
 * How long a finger holds a tab before it can be dragged.
 *
 * Touch has to be asked twice, because on a phone a finger on a tab is also a finger about to
 * scroll the page, and the two start identically. Holding still is what tells them apart: a
 * finger that moves before this is scrolling and is let go; one that waits is picking the tab up.
 */
const HOLD = 350;

interface Press {
  id: string;
  pointerId: number;
  touch: boolean;
  x: number;
  y: number;
  /** Past the slop, or held long enough: the tab is being dragged. */
  live: boolean;
  timer: number | undefined;
  /** The order the tab was picked up from, which is the order on screen until it is let go. */
  order: string[];
  /** The order letting go here would make. */
  target: string[];
}

/**
 * Where the line goes: the edge of the tab a dragged one would land beside. Before a tab
 * wherever it can be, so the line sits at the start of a row rather than dangling at the end of
 * the row above; after the last only for a drop at the very end.
 */
export interface Drop {
  id: string;
  side: "before" | "after";
}

/** Where to draw the line for `target`, or null when letting go would change nothing. */
export function dropFor(
  order: string[],
  id: string,
  target: string[],
): Drop | null {
  if (same(order, target)) return null;
  const at = target.indexOf(id);
  const next = target[at + 1];
  if (next !== undefined) return { id: next, side: "before" };
  const last = target[at - 1];
  return last === undefined ? null : { id: last, side: "after" };
}

/**
 * Tabs that can be dragged into a new order, and moved with Alt and an arrow key by somebody who
 * is not dragging.
 *
 * `ids` is the tabs that can move, in their order now. `onArrange` is handed a new order once,
 * when the tab is let go — not on every tab it passes, which would be a request per tab.
 *
 * Nothing moves while a tab is dragged. The tab stays where it was picked up, drawn as lifted,
 * and a line between two tabs says where it will land; the strip changes once, when it is let
 * go. A strip that rearranged itself under the pointer moved the very tabs the pointer was being
 * measured against, so where a tab would land depended on where the others had just jumped to.
 */
export function useArrange(
  ids: string[],
  onArrange: (order: string[]) => void,
) {
  // The order on screen once a tab has been let go, until the list it came from catches up —
  // see the effect on `key`. Null whenever the list is the truth.
  const [held, setHeld] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);

  const press = useRef<Press | null>(null);
  // A drag ends in a click on the tab it lifted. That click is the end of the drag, not a
  // choice of tab, so it is swallowed — for the rest of this event and no longer.
  const swallow = useRef(false);
  // The tab Alt and an arrow just moved, to be given focus back if moving it took it away.
  const refocus = useRef<string | null>(null);

  const latest = useRef({ ids, onArrange });
  latest.current = { ids, onArrange };

  // Let go once the list says what the drag said. Keyed on the order rather than the array,
  // which is a new one on every render of whoever passes it.
  const key = ids.join(" ");
  useEffect(() => {
    if (!press.current) setHeld(null);
  }, [key]);

  // A touch that has picked a tab up must not also scroll the page. Non-passive, and on the
  // strip from the start: a browser decides when a touch begins whether it may scroll without
  // asking, and a listener added once the drag began would be too late to be asked.
  useEffect(() => {
    if (!strip) return;
    const block = (event: TouchEvent) => {
      if (press.current?.live) event.preventDefault();
    };
    strip.addEventListener("touchmove", block, { passive: false });
    return () => strip.removeEventListener("touchmove", block);
  }, [strip]);

  useLayoutEffect(() => {
    const id = refocus.current;
    if (!id || !strip) return;
    refocus.current = null;
    const node = [
      ...strip.querySelectorAll<HTMLElement>("[data-arrange]"),
    ].find((it) => it.dataset.arrange === id);
    if (node && document.activeElement !== node) node.focus();
  });

  useEffect(() => {
    function end(commit: boolean) {
      const p = press.current;
      if (!p) return;
      window.clearTimeout(p.timer);
      press.current = null;
      setMoving(null);
      setDrop(null);
      if (p.live && commit && !same(p.target, p.order)) {
        // Held until the list catches up, so the tab does not land and then spring back for
        // the length of a round trip.
        setHeld(p.target);
        latest.current.onArrange(p.target);
      }
    }

    function move(event: globalThis.PointerEvent) {
      const p = press.current;
      if (!p || event.pointerId !== p.pointerId) return;
      if (!p.live) {
        if (Math.hypot(event.clientX - p.x, event.clientY - p.y) < SLOP) return;
        // A finger that moved before it was held is scrolling, and is let go.
        if (p.touch) return end(false);
        p.live = true;
        setMoving(p.id);
      }
      if (!strip) return;
      const others: Box[] = [];
      for (const node of strip.querySelectorAll<HTMLElement>(
        "[data-arrange]",
      )) {
        if (node.dataset.arrange !== p.id)
          others.push(node.getBoundingClientRect());
      }
      const target = moveTo(
        p.order,
        p.id,
        slotFor(event.clientX, event.clientY, others),
      );
      if (!same(target, p.target)) {
        p.target = target;
        setDrop(dropFor(p.order, p.id, target));
      }
    }

    function up(event: globalThis.PointerEvent) {
      const p = press.current;
      if (!p || event.pointerId !== p.pointerId) return;
      if (p.live) {
        swallow.current = true;
        window.setTimeout(() => (swallow.current = false), 0);
      }
      end(true);
    }

    function cancel(event: globalThis.PointerEvent) {
      if (press.current && event.pointerId === press.current.pointerId)
        end(false);
    }

    // Escape puts the tab back where it was picked up from.
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && press.current?.live) end(false);
    }

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape);
      end(false);
    };
  }, [strip]);

  /** What goes on each tab that can move. */
  function handle(id: string) {
    return {
      "data-arrange": id,
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || press.current) return;
        const p: Press = {
          id,
          pointerId: event.pointerId,
          touch: event.pointerType === "touch",
          x: event.clientX,
          y: event.clientY,
          live: false,
          timer: undefined,
          order: held ?? ids,
          target: held ?? ids,
        };
        if (p.touch) {
          p.timer = window.setTimeout(() => {
            if (press.current !== p) return;
            p.live = true;
            setMoving(p.id);
          }, HOLD);
        }
        press.current = p;
      },
      onClickCapture: (event: MouseEvent<HTMLElement>) => {
        if (!swallow.current) return;
        swallow.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
      // A long press on Android opens a menu, which is not what holding a tab to move it means.
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        if (press.current) event.preventDefault();
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (!event.altKey) return;
        const step =
          event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        if (step === 0) return;
        event.preventDefault();
        const order = held ?? ids;
        const from = order.indexOf(id);
        const to = from + step;
        if (from < 0 || to < 0 || to >= order.length) return;
        const next = moveTo(order, id, to);
        refocus.current = id;
        setHeld(next);
        onArrange(next);
      },
    };
  }

  return {
    /** The tabs that can move, in the order to draw them. */
    order: held ?? ids,
    /** The tab being dragged, to be drawn as lifted where it was picked up. */
    moving,
    /** Where it would land, as the edge of a tab to draw a line on; null for nowhere new. */
    drop,
    /** The element that holds the tabs. */
    strip: setStrip,
    handle,
  };
}
