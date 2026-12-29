// The accent follows the chosen theme: each shade is a CSS variable, set in src/index.css.
const accent = Object.fromEntries(
  [50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map(shade => [shade, `rgb(var(--accent-${shade}) / <alpha-value>)`]),
);

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: '#121214',
        surface: '#1b1b1e',
        'surface-hover': '#252529',
        border: '#2c2c30',
        muted: '#a3a1a6',
        accent,
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [
    function ({ addVariant }) {
      // Tighter menu rows on laptop-height screens
      addVariant('short', '@media (max-height: 900px)');
    },
  ],
};
