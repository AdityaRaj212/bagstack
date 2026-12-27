'use client';

import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

/* ---------- Rolling figures ---------- */

/** Set by <Figures>: amounts inside a headline roll to their value like a counter. */
export const RollContext = createContext(false);

/** Text whose digits roll into place, and roll again when they change. Everything else in it stands still. */
export const Rolling: React.FC<{ text: string }> = ({ text }) => {
  const chars = Array.from(text);
  return (
    <span className="roll">
      <span className="sr-only">{text}</span>
      <span aria-hidden className="roll-view">
        {chars.map((char, index) => {
          // Counted from the right, so the units stay the units when a figure gets longer
          const place = chars.length - index;
          return /\d/.test(char) ? (
            <span key={place} className="roll-digit" style={{ '--d': Number(char), '--i': Math.min(place, 10) } as React.CSSProperties}>
              {char}
              <span className="roll-strip">{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit => <span key={digit}>{digit}</span>)}</span>
            </span>
          ) : <span key={`c${place}`}>{char}</span>;
        })}
      </span>
    </span>
  );
};

export const useRolls = () => useContext(RollContext);

/* ---------- Sliding marker ---------- */

/**
 * Measures the chosen item inside a box so that one marker can glide between items.
 * Until it has measured, `style` is null and the item shows its own background.
 */
export function useSlider<T extends HTMLElement>(selector: string, chosen: unknown) {
  const box = useRef<T>(null);
  const [style, setStyle] = useState<React.CSSProperties | null>(null);

  const measure = useCallback(() => {
    const item = box.current?.querySelector<HTMLElement>(selector);
    if (!item || !item.offsetWidth) return setStyle(null);
    setStyle({ transform: `translate(${item.offsetLeft}px, ${item.offsetTop}px)`, width: item.offsetWidth, height: item.offsetHeight });
  }, [selector]);

  useLayoutEffect(measure, [measure, chosen]);

  useEffect(() => {
    if (!box.current) return;
    // Text gets wider when the web font arrives, and boxes change with the window
    const observer = new ResizeObserver(measure);
    observer.observe(box.current);
    box.current.querySelectorAll(selector.split('[')[0]).forEach(item => observer.observe(item));
    return () => observer.disconnect();
  }, [measure, selector]);

  return { box, style };
}

/* ---------- Timelines for the demos ---------- */

export const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** True while the element is on screen and the tab is in front. */
export function useOnScreen<T extends HTMLElement>(threshold = 0.3) {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; update(); }, { threshold });
    observer.observe(ref.current);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [threshold]);
  return { ref, visible };
}

/**
 * Steps through a scene. `durations` holds how long each step stays, in ms, and must not change between renders.
 * Time only passes while `running`, so a paused scene carries on from where it stopped.
 */
export function useTimeline(durations: readonly number[], running: boolean, { onEnd, onProgress }: { onEnd?: () => void; onProgress?: (share: number) => void } = {}) {
  const [step, setStep] = useState(0);
  const elapsed = useRef(0);
  const latest = useRef({ onEnd, onProgress });
  useEffect(() => { latest.current = { onEnd, onProgress }; });

  useEffect(() => {
    if (!running) return;
    const total = durations.reduce((sum, duration) => sum + duration, 0);
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      // A frame that comes late, e.g. after a busy spell, must not skip steps
      elapsed.current += Math.min(now - last, 100);
      last = now;
      if (elapsed.current >= total) {
        elapsed.current = 0;
        setStep(0);
        latest.current.onProgress?.(0);
        if (latest.current.onEnd) return latest.current.onEnd();
      } else {
        let before = 0;
        const current = durations.findIndex(duration => (before += duration) > elapsed.current);
        setStep(current);
        latest.current.onProgress?.(elapsed.current / total);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [durations, running]);

  return step;
}

/** Types `text` out letter by letter once `active`. Before that it is empty. */
export function useTyped(text: string, active: boolean, running: boolean, delay = 48) {
  const [count, setCount] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    setCount(0);
  }
  useEffect(() => {
    if (!active || !running || count >= text.length) return;
    const timer = setTimeout(() => setCount(count + 1), delay);
    return () => clearTimeout(timer);
  }, [active, running, count, text, delay]);
  return active ? text.slice(0, count) : '';
}
