import React from 'react';
import PublicLayout from '../../components/layout/PublicLayout';
import SectionBanner from '../../components/common/SectionBanner';
import CatalogBrowser from '../../components/common/CatalogBrowser';
import useHeroSlideshow from '../../hooks/useHeroSlideshow';
import usePublicCatalog from '../../hooks/usePublicCatalog';
import { HERO_SLIDES } from '../../components/public/publicContent';
import { LibraryBig } from 'lucide-react';

/**
 * Dedicated Catalog page — the searchable book catalog with its categories,
 * book details and availability. Filtering happens through the shared
 * CatalogBrowser so Home and Catalog behave identically.
 */
const Catalog = () => {
  const heroSlideshow = useHeroSlideshow({ slides: HERO_SLIDES });
  const catalog = usePublicCatalog();

  return (
    <PublicLayout activeId="catalog">
      {/* Banner only — every card, filter and result below stays on white */}
      <section id="catalog">
        <SectionBanner
          slides={HERO_SLIDES}
          control={heroSlideshow}
          title="Book Catalog"
          icon={LibraryBig}
          subtitle={
            <>
              Browse and explore our collection of books. Find your next great read!
              <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold align-middle">
                {catalog.totalTitles} title{catalog.totalTitles === 1 ? '' : 's'}
              </span>
            </>
          }
          compact
        />

        <div className="w-full px-4 sm:px-6 lg:px-8 pt-8 pb-12">
          <CatalogBrowser catalog={catalog} />
        </div>
      </section>
    </PublicLayout>
  );
};

export default Catalog;