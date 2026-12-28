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
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [
    function ({ addUtilities, addVariant }) {
      // Tighter menu rows on laptop-height screens
      addVariant('short', '@media (max-height: 900px)');
      // Generate accent color utilities from CSS variables
      const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
      const utilities = {};
      shades.forEach(shade => {
        utilities[`.text-accent-${shade}`] = { color: `rgb(var(--accent-${shade}))` };
        utilities[`.bg-accent-${shade}`] = { 'background-color': `rgb(var(--accent-${shade}))` };
        utilities[`.border-accent-${shade}`] = { 'border-color': `rgb(var(--accent-${shade}))` };
        // With opacity variants
        utilities[`.bg-accent-${shade}\\/10`] = { 'background-color': `rgb(var(--accent-${shade}) / 0.1)` };
        utilities[`.bg-accent-${shade}\\/20`] = { 'background-color': `rgb(var(--accent-${shade}) / 0.2)` };
        utilities[`.text-accent-${shade}\\/50`] = { color: `rgb(var(--accent-${shade}) / 0.5)` };
        utilities[`.text-accent-${shade}\\/70`] = { color: `rgb(var(--accent-${shade}) / 0.7)` };
        // Hover/focus variants
        utilities[`.hover\\:bg-accent-${shade}:hover`] = { 'background-color': `rgb(var(--accent-${shade}))` };
        utilities[`.hover\\:text-accent-${shade}:hover`] = { color: `rgb(var(--accent-${shade}))` };
        utilities[`.focus\\:border-accent-${shade}:focus`] = { 'border-color': `rgb(var(--accent-${shade}))` };
      });
      addUtilities(utilities);
    },
  ],
};
