/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F6F4EE',
        surface: '#FCFAF6',
        recessed: '#EFECE4',
        hairline: '#E2DDD2',
        ink: {
          DEFAULT: '#191816',
          muted: '#5D5952',
          subtle: '#847F75',
        },
        accent: {
          DEFAULT: '#1B4FD8',
          hover: '#1640B0',
          tint: '#EDF2FC',
        },
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Newsreader"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
}
