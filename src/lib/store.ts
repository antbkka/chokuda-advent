import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ThemeMode = 'system' | 'light' | 'dark';
export type SeasonMode = 'winter' | 'neutral';
export type AppUser = { id: number; name: string; role: 'user' | 'partner' | 'organizer'; isSuperadmin?: boolean };
type UiState = {
  theme: ThemeMode;
  season: SeasonMode;
  language: 'ru' | 'en';
  user: AppUser | null;
  openedDays: number[];
  setTheme: (theme: ThemeMode) => void;
  setSeason: (season: SeasonMode) => void;
  setLanguage: (language: 'ru' | 'en') => void;
  setUser: (user: AppUser | null) => void;
  setOpenedDays: (days: number[]) => void;
};

export const useUiStore = create<UiState>()(persist((set) => ({
  theme: 'system',
  season: 'winter',
  language: 'ru',
  user: null,
  openedDays: [],
  setTheme: (theme) => set({ theme }),
  setSeason: (season) => set({ season }),
  setLanguage: (language) => set({ language }),
  setUser: (user) => set({ user }),
  setOpenedDays: (openedDays) => set({ openedDays }),
}), {
  name: 'advent-ui-preferences',
  partialize: (state) => ({ theme: state.theme, season: state.season, language: state.language }) as UiState,
}));
