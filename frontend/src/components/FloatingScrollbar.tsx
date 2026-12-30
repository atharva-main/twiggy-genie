import { useCallback, useEffect, useRef, useState } from 'react';

const MIN_THUMB_HEIGHT = 36;
const TRACK_PADDING = 4;

/**
 * Overlay scrollbar thumb for the root document viewport.
 * Starts cleanly below the sticky `<header>` so the thumb never overlaps it,
 * with only the accent pill thumb visible over the page background.
 */
export function FloatingScrollbar() {
  const [visible, setVisible] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [topOffset, setTopOffset] = useState(0);
  const [thumbHeight, setThumbHeight] = useState(MIN_THUMB_HEIGHT);
  const [thumbTop, setThumbTop] = useState(TRACK_PADDING);
  const hideTimerRef = useRef<number | null>(null);
  const dragStartRef = useRef<{ startY: number; startScrollTop: number } | null>(null);

  const sync = useCallback(() => {
    const el = document.documentElement;
    const header = document.querySelector('header');
    const headerBottom = header
      ? Math.max(0, Math.round(header.getBoundingClientRect().bottom))
      : 0;

    const viewportH = window.innerHeight;
    const scrollH = el.scrollHeight;
    const maxScroll = scrollH - viewportH;

    setTopOffset(headerBottom);

    if (maxScroll <= 1) {
      setVisible(false);
      return;
    }

    const availableH = Math.max(0, viewportH - headerBottom);
    const usableTrack = Math.max(0, availableH - TRACK_PADDING * 2);
    const height = Math.max(
      MIN_THUMB_HEIGHT,
      Math.min(usableTrack, Math.round((viewportH / scrollH) * usableTrack)),
    );
    const maxThumbTop = Math.max(0, usableTrack - height);
    const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));

    setThumbHeight(height);
    setThumbTop(TRACK_PADDING + ratio * maxThumbTop);
    setVisible(true);
  }, []);

  useEffect(() => {
    sync();

    const onScroll = () => {
      sync();
      setScrolling(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => setScrolling(false), 900);
    };

    const ro = new ResizeObserver(sync);
    ro.observe(document.documentElement);
    ro.observe(document.body);
    const header = document.querySelector('header');
    if (header) ro.observe(header);

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', sync);

    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      ro.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', sync);
    };
  }, [sync]);

  useEffect(() => {
    if (!dragging) return;

    const onMove = (e: MouseEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const el = document.documentElement;
      const viewportH = window.innerHeight;
      const maxScroll = el.scrollHeight - viewportH;
      const availableH = Math.max(0, viewportH - topOffset);
      const usableTrack = Math.max(1, availableH - TRACK_PADDING * 2 - thumbHeight);
      const deltaY = e.clientY - start.startY;
      const nextScroll = start.startScrollTop + (deltaY / usableTrack) * maxScroll;
      window.scrollTo({ top: nextScroll, behavior: 'instant' as ScrollBehavior });
    };

    const onUp = () => {
      dragStartRef.current = null;
      setDragging(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, thumbHeight, topOffset]);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      style={{ top: `${topOffset}px` }}
      className="pointer-events-none fixed bottom-0 right-0 z-50 hidden w-3 md:block"
    >
      <div
        onMouseDown={(e) => {
          e.preventDefault();
          dragStartRef.current = {
            startY: e.clientY,
            startScrollTop: window.scrollY,
          };
          setDragging(true);
        }}
        style={{
          height: `${thumbHeight}px`,
          transform: `translateY(${thumbTop}px)`,
        }}
        className={`pointer-events-auto absolute right-1 w-1.5 cursor-pointer rounded-full bg-royal transition-[opacity,width,background-color] duration-200 hover:w-2 hover:bg-lavender ${
          scrolling || dragging ? 'opacity-90' : 'opacity-50 hover:opacity-100'
        }`}
      />
    </div>
  );
}
