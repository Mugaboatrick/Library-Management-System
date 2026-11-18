import React from 'react';
import PublicLayout from '../../components/layout/PublicLayout';
import SectionBanner from '../../components/common/SectionBanner';
import useHeroSlideshow from '../../hooks/useHeroSlideshow';
import { HERO_SLIDES, SCHOOL, CONTACT_GROUPS } from '../../components/public/publicContent';
import { Mail, School, Send } from 'lucide-react';

/** One labelled contact line. External links open in a new tab, safely. */
const ContactRow = ({ row }) => {
  const body = row.value;

  return (
    <li className="flex items-start gap-3">
      <row.icon className="mt-0.5 h-5 w-5 shrink-0 text-[#3f6115]" strokeWidth={1.9} aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{row.label}</p>
        {row.href ? (
          <a
            href={row.href}
            {...(row.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            className="text-slate-700 hover:text-[#3f6115] transition break-words"
          >
            {body}
            {row.external && (
              <Send className="ml-1 inline h-3 w-3 align-super" strokeWidth={1.9} aria-hidden="true" />
            )}
          </a>
        ) : (
          <p className="text-slate-700 break-words">{body}</p>
        )}
      </div>
    </li>
  );
};

/** Dedicated Contact Us page — the school's official contact details. */
const Contact = () => {
  const heroSlideshow = useHeroSlideshow({ slides: HERO_SLIDES });

  return (
    <PublicLayout activeId="contact">
      <section id="contact">
        <SectionBanner
          slides={HERO_SLIDES}
          control={heroSlideshow}
          title="Contact Us"
          icon={Mail}
          eyebrow="Get in touch"
          subtitle="Reach the school by email, phone or in person."
          compact
        />

        <div className="w-full px-4 sm:px-6 lg:px-8 py-16">
          {/* School identity */}
          <div className="flex flex-wrap items-center gap-4 bg-white rounded-2xl border border-gray-100 shadow-sm p-6 mb-8">
            <span className="w-12 h-12 rounded-xl bg-[#8DC640] flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true"><School className="h-6 w-6 text-white" strokeWidth={1.9} /></span>
            <div className="min-w-0">
              <h2 className="text-xl font-extrabold text-slate-900 leading-tight">{SCHOOL.name}</h2>
              <p className="text-sm text-gray-500 mt-0.5">{SCHOOL.location}</p>
            </div>
          </div>

          {/* One subsection per department — details exactly as supplied. */}
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {CONTACT_GROUPS.map((group) => (
              <div key={group.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
                <div className="flex items-center gap-2.5 mb-5">
                  <group.icon className="h-5 w-5 text-[#3f6115]" strokeWidth={1.9} aria-hidden="true" />
                  <h3 className="font-bold text-slate-900">{group.title}</h3>
                </div>
                <ul className="space-y-4">
                  {group.rows.map((row) => (
                    <ContactRow key={row.key} row={row} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
};

export default Contact;