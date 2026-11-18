import React from 'react';
import { Link } from 'react-router-dom';
import PublicLayout from '../../components/layout/PublicLayout';
import SectionBanner from '../../components/common/SectionBanner';
import useHeroSlideshow from '../../hooks/useHeroSlideshow';
import { HERO_SLIDES, STEPS } from '../../components/public/publicContent';
import { RefreshCw } from 'lucide-react';

/** Dedicated How It Works page — browsing, borrowing and returning a book. */
const HowItWorks = () => {
  const heroSlideshow = useHeroSlideshow({ slides: HERO_SLIDES });

  return (
    <PublicLayout activeId="how">
      <section id="how">
        {/* Banner only — the steps below stay clean white cards */}
        <SectionBanner
          slides={HERO_SLIDES}
          control={heroSlideshow}
          title="How it works"
          icon={RefreshCw}
          eyebrow="Get started"
          subtitle="Three simple steps from day one."
        />

        <div className="w-full px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {STEPS.map((s) => (
              <div key={s.num} className="bg-white rounded-2xl p-8 text-center border border-gray-100 shadow-sm hover:shadow-md transition">
                <div className="mb-4">
                  <span className="w-12 h-12 rounded-2xl bg-[#8DC640] text-white flex items-center justify-center text-2xl font-bold mx-auto shadow-sm">{s.num}</span>
                </div>
                <div className="mb-2 text-[#3f6115]" aria-hidden="true"><s.icon className="mx-auto h-8 w-8" strokeWidth={1.9} /></div>
                <h3 className="font-bold text-lg mb-2 text-slate-800">{s.title}</h3>
                <p className="text-sm text-slate-500">{s.desc}</p>
              </div>
            ))}
          </div>

          <div className="mt-12 text-center">
            <p className="text-gray-600 max-w-xl mx-auto mb-6">
              Ready to find something to read? Browse the catalog to see what is on the shelf right now.
            </p>
            <Link
              to="/catalog"
              className="inline-block px-8 py-3 rounded-full bg-[#8DC640] hover:bg-[#7ab332] text-white text-sm font-bold transition"
            >
              Browse Our Catalog
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
};

export default HowItWorks;