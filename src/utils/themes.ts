import type {ExpressTheme} from '../types/vpn.ts';

export interface ThemePalette {
  id: ExpressTheme;
  nameEn: string;
  nameFa: string;
  accent: string;
  accentHover: string;
  connected: string;
  connectedRing: string;
  lightBg: string;
  lightSurface: string;
  lightBorder: string;
  darkBg: string;
  darkSurface: string;
  darkBorder: string;
  previewSwatches: [string, string, string];
}

export const EXPRESS_THEMES: Record<ExpressTheme, ThemePalette> = {
  classic: {
    id: 'classic',
    nameEn: 'Classic Express',
    nameFa: 'اکسپرس کلاسیک',
    accent: '#DA3940',
    accentHover: '#C22D34',
    connected: '#008657',
    connectedRing: 'rgba(0, 134, 87, 0.16)',
    lightBg: '#F7F5F2',
    lightSurface: '#FFFFFF',
    lightBorder: '#E7E3DD',
    darkBg: '#111519',
    darkSurface: '#1B2128',
    darkBorder: '#2A333D',
    previewSwatches: ['#F7F5F2', '#DA3940', '#008657'],
  },
  midnight: {
    id: 'midnight',
    nameEn: 'Midnight Obsidian',
    nameFa: 'شب ابسیدین',
    accent: '#E2444B',
    accentHover: '#CA353C',
    connected: '#10B981',
    connectedRing: 'rgba(16, 185, 129, 0.18)',
    lightBg: '#F1F5F9',
    lightSurface: '#FFFFFF',
    lightBorder: '#E2E8F0',
    darkBg: '#0B0E14',
    darkSurface: '#151A24',
    darkBorder: '#232B3B',
    previewSwatches: ['#0B0E14', '#E2444B', '#10B981'],
  },
  forest: {
    id: 'forest',
    nameEn: 'Emerald Forest',
    nameFa: 'جنگل زمردی',
    accent: '#0F766E',
    accentHover: '#0D5F58',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.18)',
    lightBg: '#F2F7F5',
    lightSurface: '#FFFFFF',
    lightBorder: '#DCE8E3',
    darkBg: '#0D1714',
    darkSurface: '#15241F',
    darkBorder: '#243B33',
    previewSwatches: ['#F2F7F5', '#0F766E', '#059669'],
  },
  arctic: {
    id: 'arctic',
    nameEn: 'Arctic Slate',
    nameFa: 'قطبی سرد',
    accent: '#2563EB',
    accentHover: '#1D4ED8',
    connected: '#0D9488',
    connectedRing: 'rgba(13, 148, 136, 0.18)',
    lightBg: '#F4F7FB',
    lightSurface: '#FFFFFF',
    lightBorder: '#E1E8F2',
    darkBg: '#0E141D',
    darkSurface: '#17202E',
    darkBorder: '#263347',
    previewSwatches: ['#F4F7FB', '#2563EB', '#0D9488'],
  },
  sunset: {
    id: 'sunset',
    nameEn: 'Warm Coral',
    nameFa: 'مرجانی گرم',
    accent: '#E04F33',
    accentHover: '#C64026',
    connected: '#15803D',
    connectedRing: 'rgba(21, 128, 61, 0.16)',
    lightBg: '#FBF6F3',
    lightSurface: '#FFFFFF',
    lightBorder: '#EFE2DA',
    darkBg: '#171110',
    darkSurface: '#231A18',
    darkBorder: '#382A27',
    previewSwatches: ['#FBF6F3', '#E04F33', '#15803D'],
  },
};
