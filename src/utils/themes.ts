import type {ExpressTheme} from '../types/vpn.ts';

export interface ThemePalette {
  id: ExpressTheme;
  nameEn: string;
  nameFa: string;
  accent: string;
  accentHover: string;
  accentSoftLight: string;
  accentSoftDark: string;
  connected: string;
  connectedRing: string;
  lightBg: string;
  lightSurface: string;
  lightSurfaceAlt: string;
  lightBorder: string;
  darkBg: string;
  darkSurface: string;
  darkSurfaceAlt: string;
  darkBorder: string;
  heroLightGradient: string;
  heroDarkGradient: string;
  coreCardGradient: string;
  previewSwatches: [string, string, string];
}

export const EXPRESS_THEMES: Record<ExpressTheme, ThemePalette> = {
  classic: {
    id: 'classic',
    nameEn: 'Classic Express',
    nameFa: 'اکسپرس کلاسیک',
    accent: '#DA3940',
    accentHover: '#C22D34',
    accentSoftLight: 'rgba(218, 57, 64, 0.10)',
    accentSoftDark: 'rgba(218, 57, 64, 0.18)',
    connected: '#008657',
    connectedRing: 'rgba(0, 134, 87, 0.18)',
    lightBg: '#F6F3EE',
    lightSurface: '#FFFFFF',
    lightSurfaceAlt: '#EFECE6',
    lightBorder: 'rgba(120, 100, 80, 0.12)',
    darkBg: '#111519',
    darkSurface: '#1B2128',
    darkSurfaceAlt: '#232B34',
    darkBorder: 'rgba(255, 255, 255, 0.10)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #F8E8D4 0%, #F1C8A8 28%, #E59B78 58%, #DA3940 98%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #5D252C 0%, #832732 35%, #AD2D38 70%, #DA3940 100%)',
    coreCardGradient: 'linear-gradient(135deg, #007D58 0%, #055C43 100%)',
    previewSwatches: ['#F6F3EE', '#DA3940', '#008657'],
  },
  midnight: {
    id: 'midnight',
    nameEn: 'Midnight Obsidian',
    nameFa: 'شب ابسیدین',
    accent: '#6366F1',
    accentHover: '#4F46E5',
    accentSoftLight: 'rgba(99, 102, 241, 0.12)',
    accentSoftDark: 'rgba(99, 102, 241, 0.22)',
    connected: '#10B981',
    connectedRing: 'rgba(16, 185, 129, 0.20)',
    lightBg: '#EAEFF7',
    lightSurface: '#F9FBFF',
    lightSurfaceAlt: '#E1E8F3',
    lightBorder: 'rgba(51, 65, 85, 0.12)',
    darkBg: '#0B0E14',
    darkSurface: '#141923',
    darkSurfaceAlt: '#1C2331',
    darkBorder: 'rgba(255, 255, 255, 0.10)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #E0E7FF 0%, #A5B4FC 30%, #6366F1 66%, #312E81 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #312E81 0%, #4338CA 35%, #4F46E5 72%, #1E1B4B 100%)',
    coreCardGradient: 'linear-gradient(135deg, #0F766E 0%, #115E59 100%)',
    previewSwatches: ['#EAEFF7', '#6366F1', '#0B0E14'],
  },
  forest: {
    id: 'forest',
    nameEn: 'Emerald Forest',
    nameFa: 'جنگل زمردی',
    accent: '#0F766E',
    accentHover: '#0D5F58',
    accentSoftLight: 'rgba(15, 118, 110, 0.12)',
    accentSoftDark: 'rgba(20, 184, 166, 0.20)',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.20)',
    lightBg: '#E6F2ED',
    lightSurface: '#F7FCFA',
    lightSurfaceAlt: '#DCECE5',
    lightBorder: 'rgba(15, 118, 110, 0.14)',
    darkBg: '#0C1714',
    darkSurface: '#13241E',
    darkSurfaceAlt: '#1B312A',
    darkBorder: 'rgba(167, 243, 208, 0.12)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #D1FAE5 0%, #6EE7B7 30%, #10B981 62%, #0F766E 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #134E4A 0%, #0F766E 40%, #047857 75%, #064E3B 100%)',
    coreCardGradient: 'linear-gradient(135deg, #0F766E 0%, #065F46 100%)',
    previewSwatches: ['#E6F2ED', '#0F766E', '#059669'],
  },
  arctic: {
    id: 'arctic',
    nameEn: 'Arctic Slate',
    nameFa: 'قطبی سرد',
    accent: '#2563EB',
    accentHover: '#1D4ED8',
    accentSoftLight: 'rgba(37, 99, 235, 0.11)',
    accentSoftDark: 'rgba(59, 130, 246, 0.22)',
    connected: '#0D9488',
    connectedRing: 'rgba(13, 148, 136, 0.20)',
    lightBg: '#E8F0FB',
    lightSurface: '#F8FBFF',
    lightSurfaceAlt: '#DCE7F7',
    lightBorder: 'rgba(37, 99, 235, 0.13)',
    darkBg: '#0D141E',
    darkSurface: '#152030',
    darkSurfaceAlt: '#1E2C40',
    darkBorder: 'rgba(147, 197, 253, 0.12)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #DBEAFE 0%, #93C5FD 30%, #3B82F6 64%, #1D4ED8 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #1E3A8A 0%, #1D4ED8 38%, #2563EB 72%, #172554 100%)',
    coreCardGradient: 'linear-gradient(135deg, #0284C7 0%, #0F766E 100%)',
    previewSwatches: ['#E8F0FB', '#2563EB', '#0D9488'],
  },
  sunset: {
    id: 'sunset',
    nameEn: 'Warm Coral',
    nameFa: 'مرجانی گرم',
    accent: '#E04F33',
    accentHover: '#C64026',
    accentSoftLight: 'rgba(224, 79, 51, 0.11)',
    accentSoftDark: 'rgba(224, 79, 51, 0.22)',
    connected: '#15803D',
    connectedRing: 'rgba(21, 128, 61, 0.18)',
    lightBg: '#FBEFE8',
    lightSurface: '#FFFCFA',
    lightSurfaceAlt: '#F5E4DA',
    lightBorder: 'rgba(194, 65, 12, 0.13)',
    darkBg: '#171110',
    darkSurface: '#231A18',
    darkSurfaceAlt: '#2E221F',
    darkBorder: 'rgba(253, 186, 116, 0.12)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #FEF3C7 0%, #FDBA74 28%, #FB923C 58%, #E04F33 98%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #7C2D12 0%, #C2410C 38%, #EA580C 72%, #9A3412 100%)',
    coreCardGradient: 'linear-gradient(135deg, #047857 0%, #15803D 100%)',
    previewSwatches: ['#FBEFE8', '#E04F33', '#15803D'],
  },
};
