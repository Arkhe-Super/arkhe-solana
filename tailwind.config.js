/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        arkhe: {
          bg: '#070A0D',
          panel: '#0E1318',
          card: '#11161B',
          border: '#232B33',
          accent: '#65F7C2',
          accentDark: '#0FA97A',
          text: '#E8ECEF',
          muted: '#8B949E',
          danger: '#F87171',
          warn: '#FBBF24',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
