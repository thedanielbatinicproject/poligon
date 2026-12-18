import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

/** Where the chat button sits and where the window is, remembered in this browser. */
type Layout = {
  /** The button hugs the left or right edge… */
  side: 'left' | 'right';
  /** …this far from the bottom of the window. */
  bottom: number;
  /** Top-left of a window the user dragged away; null keeps it next to the button. */
  pos: { left: number; top: number } | null;
  size: { w: number; h: number };
  expanded: boolean;
};

const KEY = 'poligon.chat.layout';
export const FAB = 54;
const EDGE = 20;
const GAP = 12;
const MARGIN = 8;
const DEFAULT: Layout = {
  side: 'right',
  bottom: EDGE,
  pos: null,
  size: { w: 380, h: 560 },
  expanded: false,
};
const MIN = { w: 300, h: 360 };
/** Below this width the window fills the screen and is not dragged. */
const NARROW = 600;

function load(): Layout {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const v = JSON.parse(raw) as Partial<Layout>;
    return {
      side: v.side === 'left' ? 'left' : 'right',
      bottom: typeof v.bottom === 'number' ? v.bottom : EDGE,
      pos: v.pos && typeof v.pos.left === 'number' && typeof v.pos.top === 'number' ? v.pos : null,
      size:
        v.size && typeof v.size.w === 'number' && typeof v.size.h === 'number'
          ? v.size
          : DEFAULT.size,
      expanded: v.expanded === true,
    };
  } catch {
    return DEFAULT;
  }
}

function useViewport() {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

type Drag =
  | { kind: 'fab'; dx: number; dy: number; startX: number; startY: number; moved: boolean }
  | { kind: 'panel'; dx: number; dy: number }
  | { kind: 'resize'; startX: number; startY: number; w: number; h: number };

/**
 * Position and size of the chat button and window. Everything is clamped to the viewport on
 * every render, so neither can end up off screen (the problem with v2's draggable window).
 */
export function useChatLayout() {
  const vp = useViewport();
  const [layout, setLayout] = useState<Layout>(load);
  const [live, setLive] = useState<{ fab?: { x: number; y: number }; pos?: Layout['pos'] }>({});
  const [dragging, setDragging] = useState<Drag['kind'] | null>(null);
  const drag = useRef<Drag | null>(null);
  /** Set when a drag of the button ends, so the click that follows does not toggle the window. */
  const justDragged = useRef(false);

  const save = useCallback((next: Layout) => {
    setLayout(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Not remembered; fine.
    }
  }, []);

  const narrow = vp.w < NARROW;

  // The button.
  const fabY = clamp(vp.h - layout.bottom - FAB, MARGIN, vp.h - FAB - MARGIN);
  const fabX = layout.side === 'right' ? vp.w - EDGE - FAB : EDGE;
  const fab = live.fab ?? { x: fabX, y: fabY };

  // The window.
  const size = narrow
    ? { w: vp.w, h: vp.h }
    : layout.expanded
      ? { w: Math.min(760, vp.w - 2 * MARGIN), h: vp.h - 2 * MARGIN }
      : {
          w: clamp(layout.size.w, MIN.w, vp.w - 2 * MARGIN),
          h: clamp(layout.size.h, MIN.h, vp.h - 2 * MARGIN),
        };
  let panel: { left: number; top: number };
  const free = live.pos ?? layout.pos;
  if (narrow) panel = { left: 0, top: 0 };
  else if (free) {
    panel = {
      left: clamp(free.left, MARGIN, vp.w - size.w - MARGIN),
      top: clamp(free.top, MARGIN, vp.h - size.h - MARGIN),
    };
  } else {
    const left = layout.side === 'right' ? fab.x + FAB - size.w : fab.x;
    panel = {
      left: clamp(left, MARGIN, vp.w - size.w - MARGIN),
      top: clamp(fab.y - GAP - size.h, MARGIN, vp.h - size.h - MARGIN),
    };
  }
  const docked = !free;

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'fab') {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 5) d.moved = true;
      if (!d.moved) return;
      setDragging('fab');
      setLive({
        fab: {
          x: clamp(e.clientX - d.dx, MARGIN, vp.w - FAB - MARGIN),
          y: clamp(e.clientY - d.dy, MARGIN, vp.h - FAB - MARGIN),
        },
      });
    } else if (d.kind === 'panel') {
      setLive({ pos: { left: e.clientX - d.dx, top: e.clientY - d.dy } });
    } else {
      save({
        ...layout,
        expanded: false,
        size: {
          w: Math.max(MIN.w, d.w + e.clientX - d.startX),
          h: Math.max(MIN.h, d.h + e.clientY - d.startY),
        },
      });
    }
  };

  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDragging(null);
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    if (!d) return;
    if (d.kind === 'fab' && d.moved && live.fab) {
      // Snap to the nearer side; the CSS transition slides it there.
      const side = live.fab.x + FAB / 2 < vp.w / 2 ? 'left' : 'right';
      save({ ...layout, side, bottom: Math.round(vp.h - live.fab.y - FAB) });
      justDragged.current = true;
    }
    if (d.kind === 'panel' && live.pos) save({ ...layout, pos: panel });
    setLive({});
  };

  const capture = (e: PointerEvent) => (e.currentTarget as Element).setPointerCapture(e.pointerId);

  return {
    narrow,
    docked,
    dragging,
    expanded: layout.expanded && !narrow,
    side: layout.side,
    fabStyle: { left: fab.x, top: fab.y },
    /** Distance from the button's right edge to the window's right edge. */
    fabRight: vp.w - fab.x - FAB,
    panelStyle: { left: panel.left, top: panel.top, width: size.w, height: size.h },
    /** For the button: dragging moves it; a click without movement toggles the window. */
    fabHandlers: {
      onPointerDown: (e: PointerEvent) => {
        if (e.button !== 0) return;
        drag.current = {
          kind: 'fab',
          dx: e.clientX - fab.x,
          dy: e.clientY - fab.y,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
        };
        capture(e);
      },
      onPointerMove: onMove,
      onPointerUp: onUp,
      onPointerCancel: onUp,
    },
    /** True once after a drag: the click it produces is ignored. */
    consumeDrag: () => {
      const was = justDragged.current;
      justDragged.current = false;
      return was;
    },
    /** For the window's header: drag it anywhere (buttons in it still click). */
    headHandlers: {
      onPointerDown: (e: PointerEvent) => {
        if (narrow || e.button !== 0 || (e.target as Element).closest('button, input, a')) return;
        drag.current = { kind: 'panel', dx: e.clientX - panel.left, dy: e.clientY - panel.top };
        setDragging('panel');
        capture(e);
      },
      onPointerMove: onMove,
      onPointerUp: onUp,
      onPointerCancel: onUp,
    },
    /** For the corner grip: resize from the bottom-right; the window stops following the button. */
    resizeHandlers: {
      onPointerDown: (e: PointerEvent) => {
        if (narrow || e.button !== 0) return;
        e.stopPropagation();
        if (!layout.pos) save({ ...layout, pos: panel, size, expanded: false });
        drag.current = {
          kind: 'resize',
          startX: e.clientX,
          startY: e.clientY,
          w: size.w,
          h: size.h,
        };
        setDragging('resize');
        capture(e);
      },
      onPointerMove: onMove,
      onPointerUp: onUp,
      onPointerCancel: onUp,
    },
    toggleExpanded: () => save({ ...layout, expanded: !layout.expanded }),
    /** Back next to the button, at the default size. */
    dock: () => save({ ...layout, pos: null, expanded: false, size: DEFAULT.size }),
  };
}
