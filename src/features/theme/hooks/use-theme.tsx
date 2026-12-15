// /src/features/theme/hooks/use-theme.tsx
'use client';

import * as React from 'react';

export type Theme = 'light' | 'dark' | 'theme-ocean' | 'theme-desert' | 'theme-forest';
export type Font = 'font-body' | 'font-roboto' | 'font-lato' | 'font-courier' | 'font-script';

const ALL_THEMES: Theme[] = ['light', 'dark', 'theme-ocean', 'theme-desert', 'theme-forest'];
const ALL_FONTS: Font[] = ['font-body', 'font-roboto', 'font-lato', 'font-courier', 'font-script'];

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleDarkMode: () => void;
  font: Font;
  setFont: (font: Font) => void;
}

const ThemeContext = React.createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<Theme>('light');
  const [font, setFontState] = React.useState<Font>('font-body');

  React.useEffect(() => {
    const storedTheme = localStorage.getItem('theme') as Theme | null;
    if (storedTheme && ALL_THEMES.includes(storedTheme)) {
      setThemeState(storedTheme);
    }
    const storedFont = localStorage.getItem('font') as Font | null;
    if (storedFont && ALL_FONTS.includes(storedFont)) {
      setFontState(storedFont);
    }
  }, []);

  const setTheme = React.useCallback((newTheme: Theme) => {
    setThemeState(newTheme);
    localStorage.setItem('theme', newTheme);
  }, []);

  const toggleDarkMode = React.useCallback(() => {
    setThemeState((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('theme', next);
      return next;
    });
  }, []);

  const setFont = React.useCallback((newFont: Font) => {
    setFontState(newFont);
    localStorage.setItem('font', newFont);
  }, []);

  React.useEffect(() => {
    const root = document.documentElement;
    ALL_THEMES.forEach((t) => root.classList.remove(t));
    if (theme !== 'light') {
      root.classList.add(theme);
    }

    ALL_THEMES.forEach((t) => document.body.classList.remove(t));
    ALL_FONTS.forEach((f) => document.body.classList.remove(f));
    document.body.classList.add('antialiased', font);
    if (theme !== 'light') {
      document.body.classList.add(theme);
    }
  }, [theme, font]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleDarkMode, font, setFont }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = React.useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
