export interface CountryInfo {
  code: string;
  flag: string;
  en: string;
  fa: string;
  aliases: string[];
}

export const COUNTRY_CATALOG: CountryInfo[] = [
  {code: 'DE', flag: '🇩🇪', en: 'Germany', fa: 'آلمان', aliases: ['germany', 'deutschland', 'آلمان']},
  {code: 'NL', flag: '🇳🇱', en: 'Netherlands', fa: 'هلند', aliases: ['netherlands', 'holland', 'هلند']},
  {code: 'NO', flag: '🇳🇴', en: 'Norway', fa: 'نروژ', aliases: ['norway', 'نروژ']},
  {code: 'US', flag: '🇺🇸', en: 'United States', fa: 'ایالات متحده', aliases: ['united states', 'usa', 'u.s.a', 'america', 'آمریکا', 'امریکا', 'ایالات متحده']},
  {code: 'GB', flag: '🇬🇧', en: 'United Kingdom', fa: 'بریتانیا', aliases: ['united kingdom', 'england', 'britain', 'great britain', 'u.k.', 'انگلیس', 'انگلستان', 'بریتانیا']},
  {code: 'FR', flag: '🇫🇷', en: 'France', fa: 'فرانسه', aliases: ['france', 'فرانسه']},
  {code: 'FI', flag: '🇫🇮', en: 'Finland', fa: 'فنلاند', aliases: ['finland', 'فنلاند']},
  {code: 'SE', flag: '🇸🇪', en: 'Sweden', fa: 'سوئد', aliases: ['sweden', 'سوئد']},
  {code: 'CH', flag: '🇨🇭', en: 'Switzerland', fa: 'سوئیس', aliases: ['switzerland', 'suisse', 'schweiz', 'سوئیس', 'سوییس']},
  {code: 'TR', flag: '🇹🇷', en: 'Turkey', fa: 'ترکیه', aliases: ['turkey', 'turkiye', 'türkiye', 'ترکیه']},
  {code: 'AE', flag: '🇦🇪', en: 'United Arab Emirates', fa: 'امارات', aliases: ['united arab emirates', 'uae', 'emirates', 'dubai', 'امارات', 'دبی']},
  {code: 'CA', flag: '🇨🇦', en: 'Canada', fa: 'کانادا', aliases: ['canada', 'کانادا']},
  {code: 'SG', flag: '🇸🇬', en: 'Singapore', fa: 'سنگاپور', aliases: ['singapore', 'سنگاپور']},
  {code: 'JP', flag: '🇯🇵', en: 'Japan', fa: 'ژاپن', aliases: ['japan', 'ژاپن']},
  {code: 'KR', flag: '🇰🇷', en: 'South Korea', fa: 'کره جنوبی', aliases: ['south korea', 'korea', 'کره جنوبی', 'کره']},
  {code: 'HK', flag: '🇭🇰', en: 'Hong Kong', fa: 'هنگ کنگ', aliases: ['hong kong', 'هنگ کنگ']},
  {code: 'TW', flag: '🇹🇼', en: 'Taiwan', fa: 'تایوان', aliases: ['taiwan', 'تایوان']},
  {code: 'AU', flag: '🇦🇺', en: 'Australia', fa: 'استرالیا', aliases: ['australia', 'استرالیا']},
  {code: 'AT', flag: '🇦🇹', en: 'Austria', fa: 'اتریش', aliases: ['austria', 'اتریش']},
  {code: 'BE', flag: '🇧🇪', en: 'Belgium', fa: 'بلژیک', aliases: ['belgium', 'بلژیک']},
  {code: 'DK', flag: '🇩🇰', en: 'Denmark', fa: 'دانمارک', aliases: ['denmark', 'دانمارک']},
  {code: 'IT', flag: '🇮🇹', en: 'Italy', fa: 'ایتالیا', aliases: ['italy', 'ایتالیا']},
  {code: 'ES', flag: '🇪🇸', en: 'Spain', fa: 'اسپانیا', aliases: ['spain', 'اسپانیا']},
  {code: 'PL', flag: '🇵🇱', en: 'Poland', fa: 'لهستان', aliases: ['poland', 'لهستان']},
  {code: 'CZ', flag: '🇨🇿', en: 'Czechia', fa: 'چک', aliases: ['czechia', 'czech republic', 'czech', 'جمهوری چک', 'چک']},
  {code: 'RO', flag: '🇷🇴', en: 'Romania', fa: 'رومانی', aliases: ['romania', 'رومانی']},
  {code: 'RU', flag: '🇷🇺', en: 'Russia', fa: 'روسیه', aliases: ['russia', 'روسیه']},
  {code: 'UA', flag: '🇺🇦', en: 'Ukraine', fa: 'اوکراین', aliases: ['ukraine', 'اوکراین']},
  {code: 'IN', flag: '🇮🇳', en: 'India', fa: 'هند', aliases: ['india', 'هند', 'هندوستان']},
  {code: 'BR', flag: '🇧🇷', en: 'Brazil', fa: 'برزیل', aliases: ['brazil', 'brasil', 'برزیل']},
  {code: 'IR', flag: '🇮🇷', en: 'Iran', fa: 'ایران', aliases: ['iran', 'ایران']},
  {code: 'AM', flag: '🇦🇲', en: 'Armenia', fa: 'ارمنستان', aliases: ['armenia', 'ارمنستان']},
  {code: 'GE', flag: '🇬🇪', en: 'Georgia', fa: 'گرجستان', aliases: ['georgia', 'گرجستان']},
  {code: 'AZ', flag: '🇦🇿', en: 'Azerbaijan', fa: 'آذربایجان', aliases: ['azerbaijan', 'آذربایجان']},
  {code: 'IQ', flag: '🇮🇶', en: 'Iraq', fa: 'عراق', aliases: ['iraq', 'عراق']},
  {code: 'QA', flag: '🇶🇦', en: 'Qatar', fa: 'قطر', aliases: ['qatar', 'قطر']},
  {code: 'KW', flag: '🇰🇼', en: 'Kuwait', fa: 'کویت', aliases: ['kuwait', 'کویت']},
  {code: 'OM', flag: '🇴🇲', en: 'Oman', fa: 'عمان', aliases: ['oman', 'عمان']},
  {code: 'BH', flag: '🇧🇭', en: 'Bahrain', fa: 'بحرین', aliases: ['bahrain', 'بحرین']},
  {code: 'SA', flag: '🇸🇦', en: 'Saudi Arabia', fa: 'عربستان سعودی', aliases: ['saudi arabia', 'saudi', 'عربستان']},
  {code: 'IL', flag: '🇮🇱', en: 'Israel', fa: 'اسرائیل', aliases: ['israel', 'اسرائیل']},
  {code: 'LU', flag: '🇱🇺', en: 'Luxembourg', fa: 'لوکزامبورگ', aliases: ['luxembourg', 'لوکزامبورگ']},
  {code: 'IE', flag: '🇮🇪', en: 'Ireland', fa: 'ایرلند', aliases: ['ireland', 'ایرلند']},
  {code: 'PT', flag: '🇵🇹', en: 'Portugal', fa: 'پرتغال', aliases: ['portugal', 'پرتغال']},
  {code: 'HU', flag: '🇭🇺', en: 'Hungary', fa: 'مجارستان', aliases: ['hungary', 'مجارستان']},
  {code: 'BG', flag: '🇧🇬', en: 'Bulgaria', fa: 'بلغارستان', aliases: ['bulgaria', 'بلغارستان']},
  {code: 'GR', flag: '🇬🇷', en: 'Greece', fa: 'یونان', aliases: ['greece', 'یونان']},
  {code: 'MD', flag: '🇲🇩', en: 'Moldova', fa: 'مولداوی', aliases: ['moldova', 'مولداوی']},
  {code: 'EE', flag: '🇪🇪', en: 'Estonia', fa: 'استونی', aliases: ['estonia', 'استونی']},
  {code: 'LV', flag: '🇱🇻', en: 'Latvia', fa: 'لتونی', aliases: ['latvia', 'لتونی']},
  {code: 'LT', flag: '🇱🇹', en: 'Lithuania', fa: 'لیتوانی', aliases: ['lithuania', 'لیتوانی']},
  {code: 'KZ', flag: '🇰🇿', en: 'Kazakhstan', fa: 'قزاقستان', aliases: ['kazakhstan', 'قزاقستان']},
  {code: 'UZ', flag: '🇺🇿', en: 'Uzbekistan', fa: 'ازبکستان', aliases: ['uzbekistan', 'ازبکستان']},
  {code: 'PK', flag: '🇵🇰', en: 'Pakistan', fa: 'پاکستان', aliases: ['pakistan', 'پاکستان']},
  {code: 'MY', flag: '🇲🇾', en: 'Malaysia', fa: 'مالزی', aliases: ['malaysia', 'مالزی']},
  {code: 'TH', flag: '🇹🇭', en: 'Thailand', fa: 'تایلند', aliases: ['thailand', 'تایلند']},
  {code: 'VN', flag: '🇻🇳', en: 'Vietnam', fa: 'ویتنام', aliases: ['vietnam', 'ویتنام']},
  {code: 'ID', flag: '🇮🇩', en: 'Indonesia', fa: 'اندونزی', aliases: ['indonesia', 'اندونزی']},
  {code: 'PH', flag: '🇵🇭', en: 'Philippines', fa: 'فیلیپین', aliases: ['philippines', 'فیلیپین']},
  {code: 'CN', flag: '🇨🇳', en: 'China', fa: 'چین', aliases: ['china', 'چین']},
  {code: 'ZA', flag: '🇿🇦', en: 'South Africa', fa: 'آفریقای جنوبی', aliases: ['south africa', 'آفریقای جنوبی']},
  {code: 'EG', flag: '🇪🇬', en: 'Egypt', fa: 'مصر', aliases: ['egypt', 'مصر']},
  {code: 'AR', flag: '🇦🇷', en: 'Argentina', fa: 'آرژانتین', aliases: ['argentina', 'آرژانتین']},
  {code: 'MX', flag: '🇲🇽', en: 'Mexico', fa: 'مکزیک', aliases: ['mexico', 'مکزیک']},
  {code: 'CL', flag: '🇨🇱', en: 'Chile', fa: 'شیلی', aliases: ['chile', 'شیلی']},
  {code: 'RS', flag: '🇷🇸', en: 'Serbia', fa: 'صربستان', aliases: ['serbia', 'صربستان']},
  {code: 'SK', flag: '🇸🇰', en: 'Slovakia', fa: 'اسلواکی', aliases: ['slovakia', 'اسلواکی']},
  {code: 'HR', flag: '🇭🇷', en: 'Croatia', fa: 'کرواسی', aliases: ['croatia', 'کرواسی']},
  {code: 'SI', flag: '🇸🇮', en: 'Slovenia', fa: 'اسلوونی', aliases: ['slovenia', 'اسلوونی']},
  {code: 'CY', flag: '🇨🇾', en: 'Cyprus', fa: 'قبرس', aliases: ['cyprus', 'قبرس']},
  {code: 'AL', flag: '🇦🇱', en: 'Albania', fa: 'آلبانی', aliases: ['albania', 'آلبانی']},
  {code: 'NZ', flag: '🇳🇿', en: 'New Zealand', fa: 'نیوزیلند', aliases: ['new zealand', 'نیوزیلند']},
  {code: 'IS', flag: '🇮🇸', en: 'Iceland', fa: 'ایسلند', aliases: ['iceland', 'ایسلند']},
  {code: 'ZZ', flag: '🌐', en: 'Global / Other', fa: 'سایر کشورها', aliases: []},
];

const COUNTRY_MAP = new Map<string, CountryInfo>(COUNTRY_CATALOG.map((c) => [c.code, c]));

// Lazily built sorted name matcher across catalog + all ISO-3166 regions in English & Persian
let cachedNameMatchers: Array<{code: string; term: string; isAscii: boolean}> | null = null;

function getNameMatchers(): Array<{code: string; term: string; isAscii: boolean}> {
  if (cachedNameMatchers) return cachedNameMatchers;
  const entries = new Map<string, {code: string; term: string; isAscii: boolean}>();

  const addTerm = (code: string, rawTerm: string) => {
    const clean = rawTerm.trim().toLowerCase();
    if (clean.length < 3) return;
    if (!entries.has(`${code}:${clean}`)) {
      entries.set(`${code}:${clean}`, {
        code,
        term: clean,
        isAscii: /^[a-z0-9.\s'-]+$/i.test(clean),
      });
    }
  };

  for (const c of COUNTRY_CATALOG) {
    if (c.code === 'ZZ') continue;
    addTerm(c.code, c.en);
    addTerm(c.code, c.fa);
    for (const al of c.aliases) addTerm(c.code, al);
  }

  try {
    const enNames = new Intl.DisplayNames(['en'], {type: 'region'});
    const faNames = new Intl.DisplayNames(['fa'], {type: 'region'});
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let i = 0; i < letters.length; i++) {
      for (let j = 0; j < letters.length; j++) {
        const code = letters[i] + letters[j];
        if (code === 'ZZ' || code === 'EU' || code === 'UN' || code === 'XA' || code === 'XB') continue;
        const en = enNames.of(code);
        const fa = faNames.of(code);
        if (en && en !== code && !en.toLowerCase().includes('unknown')) {
          addTerm(code, en);
        }
        if (fa && fa !== code && !fa.includes('ناشناخته')) {
          addTerm(code, fa);
        }
      }
    }
  } catch {
    // Fallback if Intl.DisplayNames not available
  }

  cachedNameMatchers = [...entries.values()].sort((a, b) => b.term.length - a.term.length);
  return cachedNameMatchers;
}

export function normalizeCountryCode(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (clean === 'UK') return 'GB';
  if (COUNTRY_MAP.has(clean)) return clean;
  const lower = raw.trim().toLowerCase();
  for (const c of COUNTRY_CATALOG) {
    if (c.en.toLowerCase() === lower || c.fa === lower || c.aliases.includes(lower)) {
      return c.code;
    }
  }
  if (/^[A-Z]{2}$/.test(clean)) {
    return clean;
  }
  return 'ZZ';
}

export function codeToFlagEmoji(code?: string): string {
  const upper = (code || 'ZZ').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || upper === 'ZZ') return '🌐';
  return String.fromCodePoint(...[...upper].map((ch) => 127397 + ch.charCodeAt(0)));
}

export function getCountryInfo(code?: string): {code: string; flag: string; en: string; fa: string} {
  const raw = (code || 'ZZ').trim().toUpperCase();
  const upper = raw === 'UK' ? 'GB' : raw || 'ZZ';
  const found = COUNTRY_MAP.get(upper);
  if (found) return found;
  if (/^[A-Z]{2}$/.test(upper) && upper !== 'ZZ') {
    let enName = upper;
    let faName = upper;
    try {
      enName = new Intl.DisplayNames(['en'], {type: 'region'}).of(upper) || upper;
      faName = new Intl.DisplayNames(['fa'], {type: 'region'}).of(upper) || enName;
    } catch {}
    return {
      code: upper,
      flag: codeToFlagEmoji(upper),
      en: enName,
      fa: faName,
    };
  }
  return COUNTRY_MAP.get('ZZ')!;
}

/**
 * Strictly detects country from a config's name/remark via:
 * 1) Regional indicator flag emoji (e.g. 🇹🇷, 🇩🇪, 🇨🇭)
 * 2) Country name in English or Persian (or common official alias)
 * Returns 'ZZ' if neither a flag nor a country name is present in the name.
 */
export function detectCountryFromNameOnly(name: string): string {
  if (!name || !name.trim()) return 'ZZ';

  // 1. Flag emoji check (any valid regional indicator pair)
  const flagRegex = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g;
  let match: RegExpExecArray | null;
  while ((match = flagRegex.exec(name)) !== null) {
    const chars = [...match[0]];
    if (chars.length === 2) {
      const a = chars[0].codePointAt(0)! - 127397;
      const b = chars[1].codePointAt(0)! - 127397;
      if (a >= 65 && a <= 90 && b >= 65 && b <= 90) {
        const code = String.fromCharCode(a, b);
        if (code === 'UK') return 'GB';
        if (code !== 'ZZ') return code;
      }
    }
  }

  // 2. Country name check (English / Persian / aliases)
  const lower = name.toLowerCase();
  const matchers = getNameMatchers();
  for (const item of matchers) {
    if (item.isAscii) {
      const escaped = item.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[^a-z])${escaped}(?:$|[^a-z])`, 'i');
      if (regex.test(lower)) {
        return item.code;
      }
    } else if (lower.includes(item.term)) {
      return item.code;
    }
  }

  return 'ZZ';
}
