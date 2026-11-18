import React from 'react';
import HeroSlideshow from './HeroSlideshow';

/**
 * Introductory banner for the Catalog / About / Features / How-it-works
 * sections.
 *
 * It reuses the same rotating library photographs as the Home hero — driven by
 * the SAME shared timer, so the page runs one interval in total and every
 * banner moves in step with the hero.
 *
 * Only the banner carries the imagery. The section's real content (book cards,
 * feature cards, the steps) stays on a clean white background so it remains
 * calm and easy to read; a moving image never sits behind body copy or a
 * result grid.
 */
const SectionBanner = ({ slides, control, title, subtitle, eyebrow, icon: Icon, compact = false }) => (
  <div className="relative border-b border-gray-200/70">
    <HeroSlideshow
      slides={slides}
      control={control}
      variant="banner"
      label={`${title} — library images`}
      showDots={false}
    >
      <div
        className={`w-full px-5 sm:px-6 lg:px-8 flex flex-col justify-center ${
          compact ? 'py-10 sm:py-12' : 'py-14 sm:py-16'
        }`}
      >
        <div className="max-w-2xl">
          {eyebrow && (
            <span className="inline-block px-3 py-1 rounded-full bg-[#8DC640]/15 text-[#3f6115] text-xs font-bold uppercase tracking-wider mb-3">
              {eyebrow}
            </span>
          )}

          {/* This banner title IS the page's main heading, so it is the h1.
              Pages using it should not add a second one. */}
          <h1 className="flex items-center gap-3 text-2xl sm:text-3xl font-extrabold text-slate-900">
            {Icon && (
              <span className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-[#8DC640] flex items-center justify-center text-xl shrink-0 shadow-sm">
                <Icon className="h-5 w-5 sm:h-6 sm:w-6 text-white" strokeWidth={1.9} aria-hidden="true" />
              </span>
            )}
            <span className="break-words">{title}</span>
          </h1>

          {subtitle && <p className="mt-2.5 text-sm sm:text-base text-slate-600">{subtitle}</p>}
        </div>
      </div>
    </HeroSlideshow>
  </div>
);

export default SectionBanner;