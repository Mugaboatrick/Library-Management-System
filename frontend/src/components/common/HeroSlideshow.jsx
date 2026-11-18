import React from 'react';

/**
 * Slideshow surface for the Welcome page.
 *
 * This component is deliberately presentational: all timing lives in the
 * `useHeroSlideshow` hook, which the page calls once and shares with every
 * slideshow it renders. That keeps a single timer on the page rather than one
 * per instance, and keeps the Home hero and the section banners in step.
 *
 * Three looks:
 *   variant="hero"    — legacy dark scrim with white copy (no longer used).
 *   variant="light"   — the Home hero. A gentle white veil over a brightened
 *                       photograph, with DARK copy. Deliberately much lighter
 *                       than the banner veil so the picture stays the star.
 *   variant="banner"  — section banners. A denser white veil, because they sit
 *                       directly above body copy and need a calmer backdrop.
 *
 * `children` is rendered above the images (below the controls), so the hero or
 * banner copy can be written as ordinary markup by the page.
 */
const HeroSlideshow = ({
  slides = [],
  control,
  variant = 'hero',
  className = '',
  label = 'Featured images',
  showDots = true,
  // Where the photograph is anchored when the box is a different shape to the
  // image. A tall hero crops a landscape photo top and bottom, so this decides
  // which band of the picture survives — the shelves, not the ceiling.
  imgPosition = 'center',
  children
}) => {
  if (!control) {
    throw new Error('HeroSlideshow requires a `control` object from useHeroSlideshow');
  }

  const { index, go, goTo, loaded, markLoaded, reduceMotion, setPaused } = control;
  const count = slides.length;
  const isBanner = variant === 'banner';
  const isLight = variant === 'banner' || variant === 'light';

  const fade = reduceMotion ? 'transition-none' : 'transition-opacity duration-500 ease-out';

  // How much white is laid over the photograph. The hero gets a light veil so
  // the image reads clearly; banners get a denser one because their captions
  // sit on top of them.
  const veil = isBanner
    ? 'linear-gradient(90deg, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.90) 55%, rgba(255,255,255,0.76) 100%)'
    : 'linear-gradient(90deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.48) 55%, rgba(255,255,255,0.26) 100%)';

  return (
    <div
      className={`relative isolate w-full overflow-hidden ${className}`}
      role="group"
      aria-roledescription="carousel"
      aria-label={label}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      {/* Neutral backdrop so a slow connection never flashes mid-grey. */}
      <div className={`absolute inset-0 ${isLight ? 'bg-slate-100' : 'bg-slate-900'}`} aria-hidden="true" />

      {slides.map((slide, i) => (
        <div
          key={slide.src}
          className={`absolute inset-0 ${fade} ${i === index ? 'opacity-100' : 'opacity-0'}`}
          aria-hidden={i !== index}
        >
          <img
            src={slide.src}
            // Only the visible slide is announced, so screen readers are not
            // walked through every background image.
            alt={i === index ? slide.alt : ''}
            // object-cover keeps every photo undistorted whatever the box
            // proportions. The brightness lift keeps it clean and natural.
            // object-position picks the band that survives the crop — the Home
            // hero is much taller than these photos, so this keeps the shelves
            // rather than the ceiling in frame.
            style={{ objectPosition: imgPosition }}
            className={`h-full w-full object-cover brightness-[1.12] saturate-[1.04] transition-opacity duration-300 motion-reduce:transition-none ${
              loaded[i] ? 'opacity-100' : 'opacity-0'
            }`}
            // Preloading: every slide stays mounted and requests its image
            // eagerly, so the next image is already fetched AND decoded before
            // the fade starts — that is what keeps a fast 500ms crossfade free
            // of blank frames. The browser fetches each URL once, and `loaded`
            // is never reset, so nothing is re-requested on a later pass.
            loading="eager"
            decoding="async"
            draggable="false"
            onLoad={() => markLoaded(i)}
            onError={() => markLoaded(i)}
          />
        </div>
      ))}

      {isLight ? (
        /* Gentle white veil: strong enough on the left for the dark copy to
           stay legible over the darkest photograph, then easing off so the
           right-hand side of the image reads as a bright, clean photo. */
        <div
          className="absolute inset-0"
          style={{ backgroundImage: veil }}
          aria-hidden="true"
        />
      ) : (
        /* Legacy dark scrim, retained for reference. */
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(90deg, rgba(2,6,23,0.84) 0%, rgba(2,6,23,0.80) 62%, rgba(2,6,23,0.38) 80%, rgba(2,6,23,0.06) 100%)'
          }}
          aria-hidden="true"
        />
      )}

      {/* Page-supplied copy */}
      <div className={`relative z-10 ${isLight ? '' : 'drop-shadow-[0_2px_10px_rgba(2,6,23,0.45)]'}`}>
        {children}
      </div>

      {/* Controls */}
      {count > 1 && (
        <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-4 px-5 pb-4 sm:px-8 sm:pb-5">
          {showDots ? (
            <div className="flex items-center gap-2" role="tablist" aria-label="Choose slide">
              {slides.map((slide, i) => (
                <button
                  key={slide.src}
                  type="button"
                  role="tab"
                  aria-selected={i === index}
                  aria-label={`Slide ${i + 1} of ${count}`}
                  onClick={() => goTo(i)}
                  className={`h-2 rounded-full transition-all duration-300 motion-reduce:transition-none ${
                    i === index
                      ? 'w-7 bg-[#8DC640]'
                      : isLight
                        ? 'w-2.5 bg-slate-400/60 hover:bg-slate-500/80'
                        : 'w-2.5 bg-white/50 hover:bg-white/80'
                  }`}
                />
              ))}
            </div>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label="Previous image"
              className={`h-9 w-9 flex items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640] ${
                isLight
                  ? 'bg-white/85 text-slate-700 border border-slate-300 hover:bg-white'
                  : 'bg-white/15 text-white backdrop-blur-sm border border-white/25 hover:bg-white/30'
              }`}
            >
              <span aria-hidden="true">&#8249;</span>
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label="Next image"
              className={`h-9 w-9 flex items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8DC640] ${
                isLight
                  ? 'bg-white/85 text-slate-700 border border-slate-300 hover:bg-white'
                  : 'bg-white/15 text-white backdrop-blur-sm border border-white/25 hover:bg-white/30'
              }`}
            >
              <span aria-hidden="true">&#8250;</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default HeroSlideshow;