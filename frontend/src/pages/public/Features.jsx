import React from 'react';
import PublicLayout from '../../components/layout/PublicLayout';
import SectionBanner from '../../components/common/SectionBanner';
import useHeroSlideshow from '../../hooks/useHeroSlideshow';
import { HERO_SLIDES, FEATURES } from '../../components/public/publicContent';
import { Sparkles } from 'lucide-react';

/** Dedicated Features page — what the library system does and why it helps. */
const Features = () => {
  const heroSlideshow = useHeroSlideshow({ slides: HERO_SLIDES });

  return (
    <PublicLayout activeId="features">
      <section id="features">
        {/* Banner only — the feature cards below stay clean white cards */}
        <SectionBanner
          slides={HERO_SLIDES}
          control={heroSlideshow}
          title="Everything the library needs"
          icon={Sparkles}
          eyebrow="Features"
          subtitle="Purpose-built tools that make running and using the library effortless."
        />

        <div className="w-full px-4 sm:px-6 lg:px-8 py-16 bg-gray-50">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className="bg-white rounded-2xl p-6 border border-gray-100 shadow-sm hover:shadow-lg hover:-translate-y-1 hover:border-[#8DC640]/40 transition-all duration-300 motion-reduce:transform-none motion-reduce:transition-none"
              >
                <div className="mb-3 text-[#3f6115]" aria-hidden="true"><f.icon className="h-7 w-7" strokeWidth={1.9} /></div>
                <h3 className="font-bold text-gray-800 mb-2">{f.title}</h3>
                <p className="text-sm text-gray-500 leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
};

export default Features;