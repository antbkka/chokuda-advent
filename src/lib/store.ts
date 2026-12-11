import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CityId } from './api';

export type SeasonMode = 'winter' | 'neutral';
export type AppUser = { id: number; name: string; role: 'user' | 'partner' | 'organizer' | 'staff'; isSuperadmin?: boolean; photoUrl?: string | null };
type UiState = {
  season: SeasonMode;
  language: 'ru' | 'en';
  user: AppUser | null;
  openedDays: number[];
  unreadCounts: { camera: number; mail: number };
  currentCity: CityId | null;
  setSeason: (season: SeasonMode) => void;
  setLanguage: (language: 'ru' | 'en') => void;
  setUser: (user: AppUser | null) => void;
  setOpenedDays: (days: number[]) => void;
  setUnreadCounts: (counts: { camera: number; mail: number }) => void;
  setCurrentCity: (city: CityId) => void;
};

export const useUiStore = create<UiState>()(persist((set) => ({
  season: 'winter',
  language: 'ru',
  user: null,
  openedDays: [],
  unreadCounts: { camera: 0, mail: 0 },
  currentCity: null,
  setSeason: (season) => set({ season }),
  setLanguage: (language) => set({ language }),
  setUser: (user) => set({ user }),
  setOpenedDays: (openedDays) => set({ openedDays }),
  setUnreadCounts: (unreadCounts) => set({ unreadCounts }),
  setCurrentCity: (currentCity) => set({ currentCity }),
}), {
  name: 'advent-ui-preferences',
  partialize: (state) => ({ season: state.season, language: state.language }) as UiState,
}));
