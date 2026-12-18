export default {
  darkMode: 'class',
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: '#2563eb',
          'primary-hover': '#1d4ed8',
          'primary-soft': '#eff6ff',
          'primary-border': '#bfdbfe',
          green: '#024927',
          'green-dark': '#01331b',
          'green-light': '#0a6b3b',
          'green-surface': '#f0fdf4',
          'green-border': '#bbf7d0',
        },
        surface: {
          canvas: '#f8fafc',
          card: '#ffffff',
          subtle: '#f1f5f9',
          border: '#e2e8f0',
        },
        content: {
          title: '#0f172a',
          body: '#334155',
          muted: '#475569',
          subtle: '#64748b',
        },
      },
      borderRadius: {
        'button': '12px',
        'card': '18px',
        'sheet': '20px',
      },
      boxShadow: {
        'resting': '0 1px 3px 0 rgba(15, 23, 42, 0.05), 0 1px 2px -1px rgba(15, 23, 42, 0.04)',
        'hover': '0 6px 16px -3px rgba(15, 23, 42, 0.08), 0 2px 6px -1px rgba(15, 23, 42, 0.04)',
        'raised': '0 14px 28px -6px rgba(15, 23, 42, 0.10), 0 4px 10px -2px rgba(15, 23, 42, 0.05)',
        'primary': '0 4px 14px -2px rgba(37, 99, 235, 0.28), 0 2px 6px -1px rgba(37, 99, 235, 0.16)',
      },
    },
  },
  plugins: [],
}