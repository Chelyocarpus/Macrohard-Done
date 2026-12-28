/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    // Corner radius scale. Five steps, each with one job; there is no 2 px, 10 px or 16 px step, and a class that
    // is not listed here (rounded-sm, rounded-2xl, rounded-[10px]) draws no corner at all. A test keeps the code to this scale.
    // Sizes are in rem so they follow the text size setting, like everything else.
    borderRadius: {
      none: '0',
      DEFAULT: '0.25rem', // 4 px: small marks (key caps, inline code, highlights, small icon buttons)
      md: '0.375rem',     // 6 px: compact rows and buttons (sidebar rows, list actions)
      lg: '0.5rem',       // 8 px: controls (buttons, inputs, choice cards, menu items)
      xl: '0.75rem',      // 12 px: surfaces (cards, task rows, panels, dialogs, menus, messages)
      full: '9999px',     // pills, avatars and round buttons
    },
    // Type scale. Six sizes, each with one job; there is no 10, 11, 13, 15 or 18 px step, and a class that is not listed
    // here (text-lg, text-[0.9375rem]) sets no size at all. A test keeps the code to this scale.
    // Sizes are in rem, so the Large and Extra large text settings scale all of them. The pixel values are for Standard.
    fontSize: {
      xs: ['0.75rem', { lineHeight: '1rem' }],       // 12 px: the smallest text; meta lines, badges, key caps, small labels
      sm: ['0.875rem', { lineHeight: '1.25rem' }],   // 14 px: body text: task titles, buttons, fields, list names
      base: ['1rem', { lineHeight: '1.5rem' }],      // 16 px: sub-headings, large buttons, editor text
      xl: ['1.25rem', { lineHeight: '1.75rem' }],    // 20 px: panel and dialog titles, emoji icons
      '2xl': ['1.5rem', { lineHeight: '2rem' }],     // 24 px: page title on a phone, top editor heading
      '3xl': ['1.75rem', { lineHeight: '2.25rem' }], // 28 px: page title from 700 px up
    },
    extend: {
      screens: {
        'xs': '475px',
        // The UI spec's layout breakpoints: phone under 700px, three panes from 1100px
        'md': '700px',
        'lg': '1100px',
      },
      maxWidth: {
        // The column that holds a page's title, its tasks and the add bar, so on a wide screen a row's buttons stay near its title
        page: '60rem',        // 960px, with the space at its sides
        'page-inner': '58rem', // 928px: the task cards themselves (without the 16px at each side), for the bar over them
      },
      spacing: {
        '68': '17rem', // 272px (w-64 + padding)
        '20': '5rem',  // 80px (w-16 + padding)
        '400': '25rem', // 400px (384px sidebar + 16px margin)
        '408': '25.5rem', // 408px (384px sidebar + 24px margin)
        '416': '26rem', // 416px (400px sidebar + 16px margin)
        '424': '26.5rem', // 424px (400px sidebar + 24px margin)
      },
      colors: {
        // Design tokens: the values live in index.css (:root and .dark) and switch with the theme,
        // so a class like `bg-canvas` needs no `dark:` partner.
        canvas: 'rgb(var(--c-canvas) / <alpha-value>)',
        sidebar: 'rgb(var(--c-sidebar) / <alpha-value>)',
        hover: 'rgb(var(--c-hover) / <alpha-value>)',
        ink: 'rgb(var(--c-ink) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        line: 'rgb(var(--c-line) / <alpha-value>)',
        field: 'rgb(var(--c-field) / <alpha-value>)', // the border of an input; `line` is for dividers and cards
        accent: {
          DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)',
          hover: 'rgb(var(--c-accent-hover) / <alpha-value>)',
        },
        'on-accent': 'rgb(var(--c-on-accent) / <alpha-value>)',
        important: 'rgb(var(--c-important) / <alpha-value>)',
        star: {
          DEFAULT: 'rgb(var(--c-star) / <alpha-value>)', // an important star: `fill-star` with `text-star-edge`
          edge: 'rgb(var(--c-star-edge) / <alpha-value>)',
        },
        overdue: 'rgb(var(--c-overdue) / <alpha-value>)',
        done: 'rgb(var(--c-done) / <alpha-value>)',
        // Row hover and selected backgrounds: soft neutrals normally, tints of the list or tag colour on its page
        'row-hover': 'var(--row-hover)',
        'row-selected': 'var(--row-selected)',
        // The colour of the list or tag being shown (blue accent when it has none): see utils/accentTheme.ts
        list: {
          DEFAULT: 'rgb(var(--c-list) / <alpha-value>)',
          text: 'rgb(var(--c-list-text) / <alpha-value>)',
        },
        'on-list': 'rgb(var(--c-on-list) / <alpha-value>)',        // Older components still say `primary-*`; it now follows the accent token.
        primary: {
          500: 'rgb(var(--c-accent) / <alpha-value>)',
          600: 'rgb(var(--c-accent) / <alpha-value>)',
          700: 'rgb(var(--c-accent-hover) / <alpha-value>)',
        },
      },
      fontFamily: {
        // System fonts only: nothing to download, so text looks native and works offline.
        sans: ['"Segoe UI Variable"', '"Segoe UI"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'],
      },
      animation: {
        'in': 'fadeInSlideUp 0.3s ease-out',
        'slide-in-from-right': 'slideInFromRight 0.3s ease-out',
        // Short fade for messages
        'toast-in': 'toastIn 160ms ease-out',
        // The check inside a checkbox fills in over 120ms
        'check-in': 'checkIn 120ms ease-out',
      },
      keyframes: {
        fadeInSlideUp: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        toastIn: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        checkIn: {
          '0%': { opacity: '0', transform: 'scale(0.5)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        slideInFromRight: {
          '0%': { opacity: '0', transform: 'translateX(100%)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
      },
    },
  },
  plugins: [],
  darkMode: 'class',
  // `hover:` styles only apply where the device can really hover. On a touch screen a tap would otherwise leave the
  // control (or task card) looking "hovered" until the next tap elsewhere.
  future: {
    hoverOnlyWhenSupported: true,
  },
}
