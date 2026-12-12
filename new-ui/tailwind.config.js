export default {
  content: [
  './index.html',
  './src/**/*.{js,ts,jsx,tsx}'
],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        jost: ['Jost', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          DEFAULT: '#16a08f',
          dark: '#0f8173',
          soft: '#e7f5f3',
        },
        ink: '#1c1f23',
        muted: '#8a9099',
        line: '#ebedf0',
        canvas: '#f7f8f9',
        tile: '#f2f2f2',
        market: {
          amber: '#f9b934',
          amberDark: '#e5a316',
          ink: '#1f2a37',
          mist: '#c9d6df',
          paper: '#f6f6f4',
        },
      },
    },
  },
};
