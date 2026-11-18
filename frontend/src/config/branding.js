// Central branding for the whole application.
//
// Change the official name, description, tagline or logo path here and every
// displayed surface follows: dashboards, auth pages, navigation, the assistant,
// reports, printables, cards and browser metadata. Internal identifiers such as
// database names, API paths, storage keys and package names are intentionally
// untouched.
export const BRAND = Object.freeze({
  name: 'Hope Haven Library',
  description: 'Library Management System',
  tagline: 'Read • Learn • Grow',
  logoPath: '/hope-haven-library-logo.png',
  logoAlt: 'Hope Haven Library logo',
  assistantName: 'Hope Haven Library Assistant'
});

export const BRAND_NAME = BRAND.name;
export const BRAND_DESCRIPTION = BRAND.description;
export const BRAND_TAGLINE = BRAND.tagline;
export const BRAND_LOGO = BRAND.logoPath;
export const BRAND_LOGO_ALT = BRAND.logoAlt;
export const ASSISTANT_NAME = BRAND.assistantName;

export default BRAND;
