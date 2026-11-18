import React from 'react';
import { Link } from 'react-router-dom';
import PublicLayout from '../../components/layout/PublicLayout';
import HeroSlideshow from '../../components/common/HeroSlideshow';
import CatalogBrowser from '../../components/common/CatalogBrowser';
import useHeroSlideshow from '../../hooks/useHeroSlideshow';
import usePublicCatalog from '../../hooks/usePublicCatalog';
import { HERO_SLIDES, HERO_ROTATION_MS, LEADERSHIP } from '../../components/public/publicContent';
import { LibraryBig } from 'lucide-react';

/** How many books the Home page features before linking to the full catalog. */
const FEATURED_COUNT = 6;

/**
 * Public Home page: the welcome hero with the rotating library slideshow, plus
 * a short featured-books strip. The complete catalog lives on /catalog, so the
 * Home page deliberately does not repeat the whole thing.
 */
const Home = () => {
  const heroSlideshow = useHeroSlideshow({ slides: HERO_SLIDES, duration: HERO_ROTATION_MS });
  const catalog = usePublicCatalog();

  return (
    <PublicLayout transparentNav activeId="home">
      {/* ===== Welcome Hero =====
    The photograph is the point of this page, so the hero is tall enough to let
    it read as a picture rather than a strip. `min-h` (never a fixed `h`) keeps
    the copy from ever being clipped on a short screen, and the height steps up
    with the viewport so the image stays prominent on a large monitor without
    becoming a wall of photo on a phone. */}
      <section className="relative w-full">
        <HeroSlideshow
          slides={HERO_SLIDES}
          control={heroSlideshow}
          variant="light"
          label="Hope Haven Library highlights"
          imgPosition="center 42%"
        >
          <div className="relative flex items-center min-h-[460px] sm:min-h-[540px] lg:min-h-[620px] xl:min-h-[680px]">
            <div aria-hidden="true" className="absolute inset-y-0 left-0 w-full lg:w-[60%] bg-gradient-to-r from-black/65 via-black/40 to-transparent" />\p            <div className="relative w-full px-6 sm:px-10 lg:px-14 pt-20 pb-20 sm:pb-16">
              <div className="max-w-xl text-left">
                <span className="inline-block px-3 py-1 rounded-full bg-white/15 backdrop-blur-sm border border-white/30 text-xs sm:text-xs font-bold uppercase tracking-[0.2em] text-white" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}>
                  Welcome to
                </span>

                <h1 className="mt-3 text-4xl sm:text-5xl lg:text-6xl font-extrabold text-white leading-[1.05] tracking-tight" style={{ textShadow: '0 2px 14px rgba(0,0,0,0.65)' }}>
                  Hope Haven Library
                </h1>

                <p className="mt-3 text-lg sm:text-2xl font-bold tracking-tight text-white" style={{ textShadow: '0 2px 10px rgba(0,0,0,0.5)' }}>
                  Discover. Learn. Grow.
                </p>

                <p className="mt-4 max-w-lg text-sm sm:text-base lg:text-lg leading-relaxed text-white" style={{ textShadow: '0 1px 8px rgba(0,0,0,0.5)' }}>
                  Explore our collection of books and find the right resources for your studies, research and personal growth.
                </p>

                {/* Dedicated route, not a scroll to an anchor on this page. */}
                <Link
                  to="/catalog"
                  className="mt-6 inline-block px-8 py-3.5 rounded-full bg-[#8DC640] hover:bg-[#7ab332] text-white text-sm sm:text-base font-bold shadow-md shadow-slate-900/10 transition hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#8DC640]/50"
                >
                  Browse Our Catalog
                </Link>
              </div>
            </div>
          </div>
        </HeroSlideshow>
      </section>

      {/* ===== Featured books =====
          A short strip, not a second catalog: six cards, then a link onward.
          The padding is deliberately tight so the page stays focused on the
          hero above rather than scrolling through a wall of covers. */}
      <section className="w-full bg-white py-8 sm:py-10">
        <div className="w-full px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-xl bg-[#8DC640] flex items-center justify-center text-white" aria-hidden="true"><LibraryBig className="h-6 w-6" strokeWidth={1.9} /></span>
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[#2c430e]">Featured Books</h2>
                <p className="text-sm text-gray-500">
                  A selection from our collection — browse the catalog for everything.
                  <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold align-middle">
                    {catalog.totalTitles} title{catalog.totalTitles === 1 ? '' : 's'}
                  </span>
                </p>
              </div>
            </div>
          </div>

          <CatalogBrowser
            catalog={catalog}
            limit={FEATURED_COUNT}
            showToolbar={false}
            showTabs={false}
            showViewToggle={false}
            showAllLink
          />
        </div>
      </section>

      {/* ===== Contact / leadership =====
          The supplied team story and photograph: copy on the left, the team
          portrait and caption on the right. It stacks text-first on small
          screens so the caption always stays attached to the photo. */}
      <section
        id="contact-us"
        aria-labelledby="leadership-heading"
        className="w-full border-t border-slate-100 bg-[#f8f8f3]"
      >
        <div className="mx-auto w-full max-w-[1700px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
          <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1fr)] lg:gap-14 xl:gap-20">
            <div className="max-w-2xl">
              <h2
                id="leadership-heading"
                className="font-serif text-4xl font-bold leading-[1.02] tracking-tight text-slate-900 sm:text-5xl lg:text-6xl xl:text-7xl"
              >
                {LEADERSHIP.heading}
              </h2>

              <div className="mt-6 space-y-4 text-base leading-relaxed text-slate-600 sm:mt-7 sm:text-lg">
                {LEADERSHIP.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </div>

            <figure className="w-full">
              <img
                src={LEADERSHIP.photo.src}
                alt={LEADERSHIP.photo.alt}
                width={LEADERSHIP.photo.width}
                height={LEADERSHIP.photo.height}
                decoding="async"
                className="block aspect-[917/716] w-full bg-slate-200 object-cover shadow-[0_18px_45px_-22px_rgba(44,67,14,0.45)]"
              />

              <figcaption className="mt-4 text-sm leading-relaxed text-slate-500">
                {LEADERSHIP.captionPrefix}{' '}
                {LEADERSHIP.team.map((member, index) => (
                  <React.Fragment key={member.name}>
                    <strong className="font-bold text-slate-700">{member.name}</strong>
                    {`, ${member.role}`}
                    {index < LEADERSHIP.team.length - 1 ? '; ' : '.'}
                  </React.Fragment>
                ))}
              </figcaption>
            </figure>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
};

export default Home;