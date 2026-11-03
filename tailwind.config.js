/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-primary)', surface: 'var(--bg-secondary)', elevated: 'var(--bg-elevated)',
        ink: 'var(--text-primary)', muted: 'var(--text-secondary)', accent: 'var(--accent)',
        mint: 'var(--accent-mint)', warm: 'var(--accent-warm)', border: 'var(--border-subtle)',
      },
      borderRadius: { card: 'var(--radius-card)', control: 'var(--radius-control)', modal: 'var(--radius-modal)' },
      boxShadow: { soft: 'var(--shadow-soft)', float: 'var(--shadow-float)' },
      fontFamily: { sans: ['var(--font-sans)'], mono: ['var(--font-mono)'] },
    },
  },
  plugins: [],
};
