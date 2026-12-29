import { useEffect, useRef, useState } from "react";

const reduced = () => typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True once the element has scrolled into view (and stays true). */
export function useInView(threshold = 0.25) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (reduced() || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, seen];
}

/** Counts from 0 to `to` once `start` is true. */
export function useCountUp(to, start, ms = 1200, decimals = 0) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!start) return undefined;
    if (reduced()) {
      setValue(to);
      return undefined;
    }
    let frame;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(to * eased);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, start, ms]);
  return Number(value.toFixed(decimals));
}

/** Types out `lines` one after another once `start` is true. Returns the lines typed so far. */
export function useTyped(lines, start, speed = 18, pause = 380) {
  const [out, setOut] = useState([]);
  useEffect(() => {
    if (!start) return undefined;
    if (reduced()) {
      setOut(lines.map((l) => l.text));
      return undefined;
    }
    let cancelled = false;
    let timer;
    setOut([]);
    const run = (i, j) => {
      if (cancelled || i >= lines.length) return;
      const line = lines[i];
      if (line.instant) {
        setOut((o) => [...o.slice(0, i), line.text]);
        timer = setTimeout(() => run(i + 1, 0), line.wait ?? 120);
        return;
      }
      setOut((o) => [...o.slice(0, i), line.text.slice(0, j)]);
      if (j < line.text.length) timer = setTimeout(() => run(i, j + 1), speed);
      else timer = setTimeout(() => run(i + 1, 0), line.wait ?? pause);
    };
    run(0, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [lines, start, speed, pause]);
  return out;
}
