import type {AppIconId, ExpressTheme} from '../types/vpn.ts';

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
    nameEn: 'Express Classic',
    nameFa: 'اکسپرس کلاسیک',
    accent: '#DA3940',
    accentHover: '#C22D34',
    accentSoftLight: 'rgba(218, 57, 64, 0.11)',
    accentSoftDark: 'rgba(218, 57, 64, 0.20)',
    connected: '#008657',
    connectedRing: 'rgba(0, 134, 87, 0.20)',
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
  obsidian_violet: {
    id: 'obsidian_violet',
    nameEn: 'Obsidian Violet',
    nameFa: 'بنفش ابسیدین',
    accent: '#7C3AED',
    accentHover: '#6D28D9',
    accentSoftLight: 'rgba(124, 58, 237, 0.12)',
    accentSoftDark: 'rgba(139, 92, 246, 0.24)',
    connected: '#10B981',
    connectedRing: 'rgba(16, 185, 129, 0.22)',
    lightBg: '#F1EEFA',
    lightSurface: '#FCFAFF',
    lightSurfaceAlt: '#E6E0F7',
    lightBorder: 'rgba(109, 40, 217, 0.14)',
    darkBg: '#090B10',
    darkSurface: '#121520',
    darkSurfaceAlt: '#1B1F30',
    darkBorder: 'rgba(167, 139, 250, 0.14)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #EDE9FE 0%, #C4B5FD 30%, #7C3AED 68%, #2E1065 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #1E1B4B 0%, #3B0764 36%, #5B21B6 72%, #7C3AED 100%)',
    coreCardGradient: 'linear-gradient(135deg, #1D4ED8 0%, #6D28D9 100%)',
    previewSwatches: ['#090B10', '#3B82F6', '#7C3AED'],
  },
  electric_indigo: {
    id: 'electric_indigo',
    nameEn: 'Electric Indigo',
    nameFa: 'نیلی الکتریک',
    accent: '#4F46E5',
    accentHover: '#4338CA',
    accentSoftLight: 'rgba(79, 70, 229, 0.12)',
    accentSoftDark: 'rgba(99, 102, 241, 0.22)',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.20)',
    lightBg: '#ECEDF9',
    lightSurface: '#FAFBFF',
    lightSurfaceAlt: '#E0E3F6',
    lightBorder: 'rgba(79, 70, 229, 0.14)',
    darkBg: '#0B0D18',
    darkSurface: '#141729',
    darkSurfaceAlt: '#1E223A',
    darkBorder: 'rgba(165, 180, 252, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #E0E7FF 0%, #A5B4FC 30%, #6366F1 66%, #312E81 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #1E1B4B 0%, #312E81 36%, #4338CA 72%, #4F46E5 100%)',
    coreCardGradient: 'linear-gradient(135deg, #4338CA 0%, #312E81 100%)',
    previewSwatches: ['#ECEDF9', '#4F46E5', '#0B0D18'],
  },
  deep_ocean: {
    id: 'deep_ocean',
    nameEn: 'Deep Ocean',
    nameFa: 'اقیانوس عمیق',
    accent: '#0891B2',
    accentHover: '#0E7490',
    accentSoftLight: 'rgba(8, 145, 178, 0.12)',
    accentSoftDark: 'rgba(34, 211, 238, 0.22)',
    connected: '#0D9488',
    connectedRing: 'rgba(13, 148, 136, 0.20)',
    lightBg: '#E6F4F7',
    lightSurface: '#F7FCFD',
    lightSurfaceAlt: '#D7ECF1',
    lightBorder: 'rgba(8, 145, 178, 0.15)',
    darkBg: '#071419',
    darkSurface: '#0E2129',
    darkSurfaceAlt: '#152F3A',
    darkBorder: 'rgba(103, 232, 249, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #CFFAFE 0%, #67E8F9 30%, #06B6D4 64%, #155E75 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #083344 0%, #155E75 38%, #0E7490 74%, #0891B2 100%)',
    coreCardGradient: 'linear-gradient(135deg, #0E7490 0%, #115E59 100%)',
    previewSwatches: ['#E6F4F7', '#0891B2', '#071419'],
  },
  arctic: {
    id: 'arctic',
    nameEn: 'Arctic Blue',
    nameFa: 'آبی قطبی',
    accent: '#2563EB',
    accentHover: '#1D4ED8',
    accentSoftLight: 'rgba(37, 99, 235, 0.12)',
    accentSoftDark: 'rgba(59, 130, 246, 0.22)',
    connected: '#0D9488',
    connectedRing: 'rgba(13, 148, 136, 0.20)',
    lightBg: '#E8F0FB',
    lightSurface: '#F8FBFF',
    lightSurfaceAlt: '#DCE7F7',
    lightBorder: 'rgba(37, 99, 235, 0.14)',
    darkBg: '#0B131E',
    darkSurface: '#131F30',
    darkSurfaceAlt: '#1C2C42',
    darkBorder: 'rgba(147, 197, 253, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #DBEAFE 0%, #93C5FD 30%, #3B82F6 64%, #1D4ED8 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #172554 0%, #1E3A8A 38%, #1D4ED8 72%, #2563EB 100%)',
    coreCardGradient: 'linear-gradient(135deg, #0284C7 0%, #1D4ED8 100%)',
    previewSwatches: ['#E8F0FB', '#2563EB', '#0B131E'],
  },
  royal_amethyst: {
    id: 'royal_amethyst',
    nameEn: 'Royal Amethyst',
    nameFa: 'یاقوت ارغوانی',
    accent: '#9333EA',
    accentHover: '#7E22CE',
    accentSoftLight: 'rgba(147, 51, 234, 0.12)',
    accentSoftDark: 'rgba(192, 132, 252, 0.22)',
    connected: '#10B981',
    connectedRing: 'rgba(16, 185, 129, 0.20)',
    lightBg: '#F4ECFB',
    lightSurface: '#FDF9FF',
    lightSurfaceAlt: '#EBDDF8',
    lightBorder: 'rgba(147, 51, 234, 0.14)',
    darkBg: '#120A1B',
    darkSurface: '#1D112B',
    darkSurfaceAlt: '#29193C',
    darkBorder: 'rgba(216, 180, 254, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #F3E8FF 0%, #D8B4FE 30%, #A855F7 66%, #6B21A8 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #3B0764 0%, #581C87 38%, #7E22CE 72%, #9333EA 100%)',
    coreCardGradient: 'linear-gradient(135deg, #7E22CE 0%, #581C87 100%)',
    previewSwatches: ['#F4ECFB', '#9333EA', '#120A1B'],
  },
  forest: {
    id: 'forest',
    nameEn: 'Emerald Forest',
    nameFa: 'جنگل زمردی',
    accent: '#0F766E',
    accentHover: '#0D5F58',
    accentSoftLight: 'rgba(15, 118, 110, 0.12)',
    accentSoftDark: 'rgba(20, 184, 166, 0.22)',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.20)',
    lightBg: '#E6F2ED',
    lightSurface: '#F7FCFA',
    lightSurfaceAlt: '#DCECE5',
    lightBorder: 'rgba(15, 118, 110, 0.15)',
    darkBg: '#0A1613',
    darkSurface: '#11231E',
    darkSurfaceAlt: '#19312A',
    darkBorder: 'rgba(167, 243, 208, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #D1FAE5 0%, #6EE7B7 30%, #10B981 62%, #0F766E 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #064E3B 0%, #047857 40%, #0F766E 75%, #115E59 100%)',
    coreCardGradient: 'linear-gradient(135deg, #0F766E 0%, #065F46 100%)',
    previewSwatches: ['#E6F2ED', '#0F766E', '#059669'],
  },
  emerald_bright: {
    id: 'emerald_bright',
    nameEn: 'Cyber Mint',
    nameFa: 'نعنایی سایبری',
    accent: '#059669',
    accentHover: '#047857',
    accentSoftLight: 'rgba(5, 150, 105, 0.12)',
    accentSoftDark: 'rgba(52, 211, 153, 0.22)',
    connected: '#10B981',
    connectedRing: 'rgba(16, 185, 129, 0.22)',
    lightBg: '#E8F7F0',
    lightSurface: '#F8FEFB',
    lightSurfaceAlt: '#D8F0E4',
    lightBorder: 'rgba(5, 150, 105, 0.15)',
    darkBg: '#091511',
    darkSurface: '#10231C',
    darkSurfaceAlt: '#173127',
    darkBorder: 'rgba(110, 231, 183, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #ECFDF5 0%, #A7F3D0 30%, #34D399 64%, #059669 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #022C22 0%, #065F46 38%, #047857 72%, #059669 100%)',
    coreCardGradient: 'linear-gradient(135deg, #059669 0%, #064E3B 100%)',
    previewSwatches: ['#E8F7F0', '#10B981', '#091511'],
  },
  sunset: {
    id: 'sunset',
    nameEn: 'Warm Coral',
    nameFa: 'مرجانی گرم',
    accent: '#E04F33',
    accentHover: '#C64026',
    accentSoftLight: 'rgba(224, 79, 51, 0.12)',
    accentSoftDark: 'rgba(224, 79, 51, 0.22)',
    connected: '#15803D',
    connectedRing: 'rgba(21, 128, 61, 0.20)',
    lightBg: '#FBEFE8',
    lightSurface: '#FFFCFA',
    lightSurfaceAlt: '#F5E4DA',
    lightBorder: 'rgba(194, 65, 12, 0.14)',
    darkBg: '#17100E',
    darkSurface: '#231815',
    darkSurfaceAlt: '#2E201C',
    darkBorder: 'rgba(253, 186, 116, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #FEF3C7 0%, #FDBA74 28%, #FB923C 58%, #E04F33 98%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #7C2D12 0%, #C2410C 38%, #EA580C 72%, #E04F33 100%)',
    coreCardGradient: 'linear-gradient(135deg, #047857 0%, #15803D 100%)',
    previewSwatches: ['#FBEFE8', '#E04F33', '#15803D'],
  },
  rose_quartz: {
    id: 'rose_quartz',
    nameEn: 'Rose Crimson',
    nameFa: 'رز کوارتز',
    accent: '#E11D48',
    accentHover: '#BE123C',
    accentSoftLight: 'rgba(225, 29, 72, 0.11)',
    accentSoftDark: 'rgba(251, 113, 133, 0.22)',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.20)',
    lightBg: '#FCECF0',
    lightSurface: '#FFF9FB',
    lightSurfaceAlt: '#F8DCE3',
    lightBorder: 'rgba(225, 29, 72, 0.14)',
    darkBg: '#180B10',
    darkSurface: '#241219',
    darkSurfaceAlt: '#311923',
    darkBorder: 'rgba(253, 164, 175, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #FFE4E6 0%, #FDA4AF 30%, #F43F5E 64%, #BE123C 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #4C0519 0%, #881337 38%, #BE123C 72%, #E11D48 100%)',
    coreCardGradient: 'linear-gradient(135deg, #BE123C 0%, #881337 100%)',
    previewSwatches: ['#FCECF0', '#E11D48', '#180B10'],
  },
  amber_gold: {
    id: 'amber_gold',
    nameEn: 'Amber Gold',
    nameFa: 'طلایی کهربایی',
    accent: '#D97706',
    accentHover: '#B45309',
    accentSoftLight: 'rgba(217, 119, 6, 0.12)',
    accentSoftDark: 'rgba(251, 191, 36, 0.22)',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.20)',
    lightBg: '#FAF3E6',
    lightSurface: '#FFFDF8',
    lightSurfaceAlt: '#F4E8D1',
    lightBorder: 'rgba(180, 83, 9, 0.15)',
    darkBg: '#161109',
    darkSurface: '#221A0E',
    darkSurfaceAlt: '#2E2314',
    darkBorder: 'rgba(252, 211, 77, 0.13)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #FEF3C7 0%, #FDE68A 30%, #F59E0B 66%, #B45309 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #451A03 0%, #78350F 38%, #B45309 72%, #D97706 100%)',
    coreCardGradient: 'linear-gradient(135deg, #B45309 0%, #78350F 100%)',
    previewSwatches: ['#FAF3E6', '#D97706', '#161109'],
  },
  monochrome: {
    id: 'monochrome',
    nameEn: 'Monochrome Noir',
    nameFa: 'سیاه و سفید مینیمال',
    accent: '#1E293B',
    accentHover: '#0F172A',
    accentSoftLight: 'rgba(30, 41, 59, 0.10)',
    accentSoftDark: 'rgba(148, 163, 184, 0.20)',
    connected: '#059669',
    connectedRing: 'rgba(5, 150, 105, 0.20)',
    lightBg: '#F1F5F9',
    lightSurface: '#FFFFFF',
    lightSurfaceAlt: '#E2E8F0',
    lightBorder: 'rgba(15, 23, 42, 0.12)',
    darkBg: '#09090B',
    darkSurface: '#141417',
    darkSurfaceAlt: '#202026',
    darkBorder: 'rgba(255, 255, 255, 0.11)',
    heroLightGradient:
      'radial-gradient(circle at 50% 88%, #F8FAFC 0%, #CBD5E1 34%, #64748B 68%, #1E293B 100%)',
    heroDarkGradient:
      'radial-gradient(circle at 50% 88%, #18181B 0%, #27272A 38%, #3F3F46 72%, #52525B 100%)',
    coreCardGradient: 'linear-gradient(135deg, #1E293B 0%, #09090B 100%)',
    previewSwatches: ['#F1F5F9', '#1E293B', '#09090B'],
  },
};

export interface AppIconOption {
  id: AppIconId;
  nameEn: string;
  nameFa: string;
  accent: string;
  src: string;
}

export const APP_ICONS: AppIconOption[] = [
  {
    id: 'original',
    nameEn: 'Original Fire',
    nameFa: 'اصلی (آتشین)',
    accent: '#FF6A00',
    src: '/icons/icon_original.png',
  },
  ...(Object.values(EXPRESS_THEMES) as ThemePalette[]).map((t) => ({
    id: t.id as AppIconId,
    nameEn: t.nameEn,
    nameFa: t.nameFa,
    accent: t.accent,
    src: `/icons/icon_${t.id}.png`,
  })),
];

export function getAppIconOption(id?: string | null): AppIconOption {
  return APP_ICONS.find((item) => item.id === id) || APP_ICONS[0];
}
