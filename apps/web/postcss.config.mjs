/**
 * PostCSS pipeline for the web host. Tailwind v4 needs only this plugin;
 * content scanning is automatic (it starts from this CSS file).
 */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
