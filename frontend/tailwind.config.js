/** @type {import('tailwindcss').Config} */
//
// Brand green: #8DC640 (RGB 141, 198, 64).
//
// The whole hue family is anchored on it. The 500 step IS the brand color;
// darker steps (700-900) exist so text, links, headings and icons keep enough
// contrast on light surfaces, and lighter steps (50-200) are its tints for
// badge/card backgrounds. `green` and `emerald` are remapped to the same
// family so every existing status/success/available style follows the brand
// without touching component code. `blue` stays aliased to the brand family,
// exactly as it was before (this project has always used blue-* as brand).
const brand = {
  50: '#f6fbe7',
  100: '#eaf6cd',
  200: '#d7efa2',
  300: '#bde372',
  400: '#a2cf52',
  500: '#8DC640',
  600: '#74a831',
  700: '#57841f',
  800: '#3f6115',
  900: '#2c430e'
};

module.exports = {
  darkMode: 'class',
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {
      // One shared, readable type scale for the whole app. The values live in
      // index.css as custom properties so the scale can be tuned in one place.
      // Existing text-5xl and larger utilities keep Tailwind's defaults.
      fontSize: {
        '2xs': ['var(--font-size-2xs)', { lineHeight: 'var(--line-height-2xs)' }],
        xs: ['var(--font-size-xs)', { lineHeight: 'var(--line-height-xs)' }],
        sm: ['var(--font-size-sm)', { lineHeight: 'var(--line-height-sm)' }],
        base: ['var(--font-size-base)', { lineHeight: 'var(--line-height-base)' }],
        lg: ['var(--font-size-lg)', { lineHeight: 'var(--line-height-lg)' }],
        xl: ['var(--font-size-xl)', { lineHeight: 'var(--line-height-xl)' }],
        '2xl': ['var(--font-size-2xl)', { lineHeight: 'var(--line-height-2xl)' }],
        '3xl': ['var(--font-size-3xl)', { lineHeight: 'var(--line-height-3xl)' }],
        '4xl': ['var(--font-size-4xl)', { lineHeight: 'var(--line-height-4xl)' }],
      },
      colors: {
        blue: brand,
        primary: brand,
        green: brand,
        emerald: brand,
        accent: {
          400: '#d9f99d',
          500: '#bef264',
          600: '#a3e635'
        }
      }
    },
  },
  plugins: [],
}
