import React from 'react';
import { Link } from 'react-router-dom';
import PublicLayout from '../../components/layout/PublicLayout';
import SectionBanner from '../../components/common/SectionBanner';
import useHeroSlideshow from '../../hooks/useHeroSlideshow';
import { HERO_SLIDES, ABOUT_POINTS, ABOUT_STATS, MISSION } from '../../components/public/publicContent';
import { Lightbulb } from 'lucide-react';
import { BRAND } from '../../config/branding';

/** Dedicated About Us page — what the library is, who it serves and why. */
const About = () => {
  const heroSlideshow = useHeroSlideshow({ slides: HERO_SLIDES });

  return (
    <PublicLayout activeId="about">
      <section id="about">
        <SectionBanner
          slides={HERO_SLIDES}
          control={heroSlideshow}
          title={`About ${BRAND.name}`}
          icon={Lightbulb}
          eyebrow="Who we are"
          subtitle="A complete digital solution built for modern school libraries."
        />

        <div className="w-full px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <div>
              <h2 className="text-3xl sm:text-4xl font-extrabold mb-6 text-slate-900">
                What is <span className="text-[#3f6115]">{BRAND.name}</span>?
              </h2>
              <p className="text-gray-600 leading-relaxed mb-4">
                {BRAND.name} is a complete {BRAND.description.toLowerCase()} built for modern school
                libraries. We replace paper cards, stamp books and manual fine ledgers with a fast, secure and
                friendly system that everyone can use in seconds.
              </p>
              <ul className="space-y-3 text-gray-700 mb-8">
                {ABOUT_POINTS.map((p) => (
                  <li key={p.title} className="flex items-start gap-3">
                    <p.icon className="mt-0.5 h-5 w-5 shrink-0 text-[#3f6115]" strokeWidth={1.9} aria-hidden="true" />
                    <span><strong>{p.title}</strong> {p.text}</span>
                  </li>
                ))}
              </ul>
              <Link
                to="/features"
                className="inline-block px-6 py-3 rounded-full font-semibold text-white bg-[#8DC640] hover:bg-[#7ab332] transition"
              >
                Explore Features
              </Link>
            </div>

            <div className="relative">
              <div className="absolute -inset-6 bg-gradient-to-br from-[#8DC640]/25 to-[#3f6115]/20 rounded-3xl"></div>
              <div className="relative bg-white/90 backdrop-blur rounded-3xl p-8 shadow-2xl">
                <div className="grid grid-cols-2 gap-4">
                  {ABOUT_STATS.map((i) => (
                    <div key={i.value} className="bg-white/70 rounded-2xl p-5 text-center border border-gray-100">
                      <div className="mb-2 flex justify-center text-[#3f6115]" aria-hidden="true"><i.icon className="h-7 w-7" strokeWidth={1.9} /></div>
                      <div className="font-semibold text-gray-800 text-sm">{i.value}</div>
                      <div className="text-xs text-gray-500 mt-1">{i.sub}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ---- Our Mission ----
              Sits inside the existing About section, below the overview, so
              the page keeps a single h1 (the banner) and one clear level of
              h2 headings. A soft brand-tinted panel with a green rule keeps it
              visually distinct without breaking the white-dominant design. */}
          <div className="mt-16 rounded-3xl border border-[#8DC640]/25 bg-[#F8FAFC] p-7 sm:p-10 lg:p-12">
            <div className="flex items-center gap-3.5">
              <span
                aria-hidden="true"
                className="w-12 h-12 rounded-2xl bg-[#8DC640] flex items-center justify-center text-2xl shrink-0 shadow-sm"
              >
                <MISSION.icon className="h-6 w-6 text-white" strokeWidth={1.9} aria-hidden="true" />
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{MISSION.title}</h2>
            </div>

            <div className="mt-6 border-l-4 border-[#8DC640] pl-5 sm:pl-6 max-w-3xl">
              {MISSION.paragraphs.map((text, i) => (
                <p
                  key={i}
                  className={`text-gray-600 leading-relaxed ${i > 0 ? 'mt-4' : ''}`}
                >
                  {text}
                </p>
              ))}
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
};

export default About;