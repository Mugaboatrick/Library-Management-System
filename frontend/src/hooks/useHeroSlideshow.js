import { useCallback, useEffect, useState } from 'react';

/**
 * Shared state for the Welcome page image slideshow.
 *
 * The Home hero and the Catalog / About / Features / How-it-works banners all
 * show the same rotating images, so they must stay in step and — crucially —
 * must NOT each run their own `setInterval`. This hook is called ONCE by the
 * page and its result is passed down to every `HeroSlideshow`, which leaves
 * exactly one timer for the whole page no matter how many slideshows render.
 *
 * - One interval, torn down whenever it should not be running.
 * - Pauses on hover/focus and while the tab is hidden.
 * - Honours `prefers-reduced-motion`: no rotation, no fade.
 * - Tracks which images have decoded so a fast crossfade never reveals a
 *   half-loaded picture, and never re-marks one that is already loaded.
 */
const useHeroSlideshow = ({ slides = [], duration = 3000 } = {}) => {
  const count = slides.length;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [loaded, setLoaded] = useState({});

  const go = useCallback((delta) => {
    setIndex((i) => (i + delta + count) % count);
  }, [count]);

  const goTo = useCallback((next) => {
    setIndex(next);
  }, []);

  // Follow the OS reduced-motion setting, including changes made while open.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduceMotion(mq.matches);

    const onChange = (e) => setReduceMotion(e.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange); // older Safari
    return () => mq.removeListener(onChange);
  }, []);

  // Do not rotate while the tab is in the background, so returning does not
  // skip ahead.
  useEffect(() => {
    const onVisibility = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // The single timer for every slideshow on the page.
  useEffect(() => {
    if (count < 2 || paused || reduceMotion || tabHidden) return undefined;
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % count);
    }, duration);
    return () => clearInterval(id);
  }, [count, paused, reduceMotion, tabHidden, duration]);

  const markLoaded = useCallback((i) => {
    setLoaded((prev) => (prev[i] ? prev : { ...prev, [i]: true }));
  }, []);

  return {
    index,
    go,
    goTo,
    loaded,
    markLoaded,
    reduceMotion,
    paused,
    setPaused
  };
};

export default useHeroSlideshow;