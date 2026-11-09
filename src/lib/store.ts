import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type SeasonMode = 'winter' | 'neutral';
export type AppUser = { id: number; name: string; role: 'user' | 'partner' | 'organizer'; isSuperadmin?: boolean; photoUrl?: string | null };
type UiState = {
  season: SeasonMode;
  language: 'ru' | 'en';
  user: AppUser | null;
  openedDays: number[];
  unreadCounts: { camera: number; mail: number };
  setSeason: (season: SeasonMode) => void;
  setLanguage: (language: 'ru' | 'en') => void;
  setUser: (user: AppUser | null) => void;
  setOpenedDays: (days: number[]) => void;
  setUnreadCounts: (counts: { camera: number; mail: number }) => void;
};

export const useUiStore = create<UiState>()(persist((set) => ({
  season: 'winter',
  language: 'ru',
  user: null,
  openedDays: [],
  unreadCounts: { camera: 0, mail: 0 },
  setSeason: (season) => set({ season }),
  setLanguage: (language) => set({ language }),
  setUser: (user) => set({ user }),
  setOpenedDays: (openedDays) => set({ openedDays }),
  setUnreadCounts: (unreadCounts) => set({ unreadCounts }),
}), {
  name: 'advent-ui-preferences',
  partialize: (state) => ({ season: state.season, language: state.language }) as UiState,
}));
