// Text that resolves out of random ASCII, on first load and again on hover.
//
// Characters settle left to right, so the real word is readable within about
// half a second. Screen readers get the real text only: the scrambled copy is
// hidden from them. With reduced motion asked for, the text is simply shown.
//
// Hover is listened for on the nearest link or button around the text, so a
// nav link scrambles when the pointer enters its padding, not only its letters.

import { useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';

const GLYPHS = '!<>-_\\/[]{}=+*^?#$%&@0123456789ABCDEFXZ';
const FRAME_MS = 28;

function randomGlyph() {
  return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
}

export function ScrambleText({
  text,
  durationMs = 520,
  className,
}: {
  text: string;
  durationMs?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const [shown, setShown] = useState(text);
  const timer = useRef<number | null>(null);
  const holder = useRef<HTMLSpanElement>(null);

  const scramble = useCallback(() => {
    if (reduceMotion) return;
    if (timer.current !== null) window.clearInterval(timer.current);
    const started = performance.now();
    timer.current = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / durationMs);
      const settled = Math.floor(progress * text.length);
      setShown(
        [...text]
          .map((character, index) =>
            index < settled || character === ' ' ? character : randomGlyph(),
          )
          .join(''),
      );
      if (progress >= 1 && timer.current !== null) {
        window.clearInterval(timer.current);
        timer.current = null;
      }
    }, FRAME_MS);
  }, [text, durationMs, reduceMotion]);

  useEffect(() => {
    setShown(text);
    scramble();
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current);
    };
  }, [text, scramble]);

  useEffect(() => {
    const host = holder.current?.closest('a, button') ?? holder.current;
    if (!host) return;
    host.addEventListener('mouseenter', scramble);
    return () => host.removeEventListener('mouseenter', scramble);
  }, [scramble]);

  return (
    // Relative, so the hidden copy is positioned (and clipped) inside a scrolling menu.
    <span className={className} ref={holder} style={{ position: 'relative' }}>
      <span className="visually-hidden">{text}</span>
      <span aria-hidden="true">{shown}</span>
    </span>
  );
}
