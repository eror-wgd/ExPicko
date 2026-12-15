export interface CountryInfo {
  code: string;
  flag: string;
  en: string;
  fa: string;
  keywords: string[];
}

export const COUNTRY_CATALOG: CountryInfo[] = [
  {code: 'DE', flag: '🇩🇪', en: 'Germany', fa: 'آلمان', keywords: ['germany', 'deutschland', 'frankfurt', 'munich', 'berlin', 'falkenstein', 'nuremberg', 'hetzner', 'de']},
  {code: 'NL', flag: '🇳🇱', en: 'Netherlands', fa: 'هلند', keywords: ['netherlands', 'holland', 'amsterdam', 'rotterdam', 'nl']},
  {code: 'NO', flag: '🇳🇴', en: 'Norway', fa: 'نروژ', keywords: ['norway', 'oslo', 'bergen', 'no']},
  {code: 'US', flag: '🇺🇸', en: 'United States', fa: 'ایالات متحده', keywords: ['united states', 'usa', 'america', 'new york', 'los angeles', 'chicago', 'miami', 'dallas', 'ashburn', 'seattle', 'silicon valley', 'san jose', 'us']},
  {code: 'GB', flag: '🇬🇧', en: 'United Kingdom', fa: 'بریتانیا', keywords: ['united kingdom', 'uk', 'england', 'london', 'manchester', 'gb']},
  {code: 'FR', flag: '🇫🇷', en: 'France', fa: 'فرانسه', keywords: ['france', 'paris', 'marseille', 'strasbourg', 'ovh', 'fr']},
  {code: 'FI', flag: '🇫🇮', en: 'Finland', fa: 'فنلاند', keywords: ['finland', 'helsinki', 'fi']},
  {code: 'SE', flag: '🇸🇪', en: 'Sweden', fa: 'سوئد', keywords: ['sweden', 'stockholm', 'se']},
  {code: 'CH', flag: '🇨🇭', en: 'Switzerland', fa: 'سوئیس', keywords: ['switzerland', 'zurich', 'geneva', 'ch']},
  {code: 'TR', flag: '🇹🇷', en: 'Turkey', fa: 'ترکیه', keywords: ['turkey', 'turkiye', 'istanbul', 'ankara', 'izmir', 'tr']},
  {code: 'AE', flag: '🇦🇪', en: 'United Arab Emirates', fa: 'امارات', keywords: ['uae', 'dubai', 'abu dhabi', 'emirates', 'ae']},
  {code: 'CA', flag: '🇨🇦', en: 'Canada', fa: 'کانادا', keywords: ['canada', 'toronto', 'montreal', 'vancouver', 'ca']},
  {code: 'SG', flag: '🇸🇬', en: 'Singapore', fa: 'سنگاپور', keywords: ['singapore', 'sg']},
  {code: 'JP', flag: '🇯🇵', en: 'Japan', fa: 'ژاپن', keywords: ['japan', 'tokyo', 'osaka', 'jp']},
  {code: 'KR', flag: '🇰🇷', en: 'South Korea', fa: 'کره جنوبی', keywords: ['korea', 'seoul', 'kr']},
  {code: 'HK', flag: '🇭🇰', en: 'Hong Kong', fa: 'هنگ کنگ', keywords: ['hong kong', 'hk']},
  {code: 'TW', flag: '🇹🇼', en: 'Taiwan', fa: 'تایوان', keywords: ['taiwan', 'taipei', 'tw']},
  {code: 'AU', flag: '🇦🇺', en: 'Australia', fa: 'استرالیا', keywords: ['australia', 'sydney', 'melbourne', 'au']},
  {code: 'AT', flag: '🇦🇹', en: 'Austria', fa: 'اتریش', keywords: ['austria', 'vienna', 'at']},
  {code: 'BE', flag: '🇧🇪', en: 'Belgium', fa: 'بلژیک', keywords: ['belgium', 'brussels', 'be']},
  {code: 'DK', flag: '🇩🇰', en: 'Denmark', fa: 'دانمارک', keywords: ['denmark', 'copenhagen', 'dk']},
  {code: 'IT', flag: '🇮🇹', en: 'Italy', fa: 'ایتالیا', keywords: ['italy', 'milan', 'rome', 'it']},
  {code: 'ES', flag: '🇪🇸', en: 'Spain', fa: 'اسپانیا', keywords: ['spain', 'madrid', 'barcelona', 'es']},
  {code: 'PL', flag: '🇵🇱', en: 'Poland', fa: 'لهستان', keywords: ['poland', 'warsaw', 'pl']},
  {code: 'CZ', flag: '🇨🇿', en: 'Czechia', fa: 'چک', keywords: ['czech', 'prague', 'cz']},
  {code: 'RO', flag: '🇷🇴', en: 'Romania', fa: 'رومانی', keywords: ['romania', 'bucharest', 'ro']},
  {code: 'RU', flag: '🇷🇺', en: 'Russia', fa: 'روسیه', keywords: ['russia', 'moscow', 'petersburg', 'ru']},
  {code: 'UA', flag: '🇺🇦', en: 'Ukraine', fa: 'اوکراین', keywords: ['ukraine', 'kyiv', 'ua']},
  {code: 'IN', flag: '🇮🇳', en: 'India', fa: 'هند', keywords: ['india', 'mumbai', 'bangalore', 'delhi', 'in']},
  {code: 'BR', flag: '🇧🇷', en: 'Brazil', fa: 'برزیل', keywords: ['brazil', 'sao paulo', 'br']},
  {code: 'IR', flag: '🇮🇷', en: 'Iran', fa: 'ایران', keywords: ['iran', 'tehran', 'ir']},
  {code: 'AM', flag: '🇦🇲', en: 'Armenia', fa: 'ارمنستان', keywords: ['armenia', 'yerevan', 'am']},
  {code: 'GE', flag: '🇬🇪', en: 'Georgia', fa: 'گرجستان', keywords: ['georgia', 'tbilisi', 'ge']},
  {code: 'IL', flag: '🇮🇱', en: 'Israel', fa: 'اسرائیل', keywords: ['israel', 'tel aviv', 'il']},
  {code: 'LU', flag: '🇱🇺', en: 'Luxembourg', fa: 'لوکزامبورگ', keywords: ['luxembourg', 'lu']},
  {code: 'IE', flag: '🇮🇪', en: 'Ireland', fa: 'ایرلند', keywords: ['ireland', 'dublin', 'ie']},
  {code: 'PT', flag: '🇵🇹', en: 'Portugal', fa: 'پرتغال', keywords: ['portugal', 'lisbon', 'pt']},
  {code: 'HU', flag: '🇭🇺', en: 'Hungary', fa: 'مجارستان', keywords: ['hungary', 'budapest', 'hu']},
  {code: 'BG', flag: '🇧🇬', en: 'Bulgaria', fa: 'بلغارستان', keywords: ['bulgaria', 'sofia', 'bg']},
  {code: 'GR', flag: '🇬🇷', en: 'Greece', fa: 'یونان', keywords: ['greece', 'athens', 'gr']},
  {code: 'MD', flag: '🇲🇩', en: 'Moldova', fa: 'مولداوی', keywords: ['moldova', 'chisinau', 'md']},
  {code: 'EE', flag: '🇪🇪', en: 'Estonia', fa: 'استونی', keywords: ['estonia', 'tallinn', 'ee']},
  {code: 'LV', flag: '🇱🇻', en: 'Latvia', fa: 'لتونی', keywords: ['latvia', 'riga', 'lv']},
  {code: 'LT', flag: '🇱🇹', en: 'Lithuania', fa: 'لیتوانی', keywords: ['lithuania', 'vilnius', 'lt']},
  {code: 'ZZ', flag: '🌐', en: 'Global / Other', fa: 'سایر کشورها', keywords: []},
];

const COUNTRY_MAP = new Map<string, CountryInfo>(COUNTRY_CATALOG.map((c) => [c.code, c]));

export function normalizeCountryCode(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (clean === 'UK') return 'GB';
  if (COUNTRY_MAP.has(clean)) return clean;
  // Try matching by full English name
  const lower = raw.trim().toLowerCase();
  for (const c of COUNTRY_CATALOG) {
    if (c.en.toLowerCase() === lower || c.keywords.includes(lower)) {
      return c.code;
    }
  }
  // If valid 2-letter ISO code not in static list, synthesize flag emoji
  if (/^[A-Z]{2}$/.test(clean)) {
    return clean;
  }
  return 'ZZ';
}

export function codeToFlagEmoji(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || upper === 'ZZ') return '🌐';
  return String.fromCodePoint(...[...upper].map((ch) => 127397 + ch.charCodeAt(0)));
}

export function getCountryInfo(code: string): {code: string; flag: string; en: string; fa: string} {
  const upper = code.toUpperCase() === 'UK' ? 'GB' : code.toUpperCase();
  const found = COUNTRY_MAP.get(upper);
  if (found) return found;
  if (/^[A-Z]{2}$/.test(upper) && upper !== 'ZZ') {
    let regionName = upper;
    try {
      const displayNames = new Intl.DisplayNames(['en'], {type: 'region'});
      regionName = displayNames.of(upper) || upper;
    } catch {}
    return {
      code: upper,
      flag: codeToFlagEmoji(upper),
      en: regionName,
      fa: regionName,
    };
  }
  return COUNTRY_MAP.get('ZZ')!;
}

export function detectCountryFromText(text: string, host?: string): string {
  const combined = `${text} ${host || ''}`;
  // 1. Check flag emojis directly
  for (const c of COUNTRY_CATALOG) {
    if (c.code !== 'ZZ' && combined.includes(c.flag)) {
      return c.code;
    }
  }
  // 2. Check regional indicator pairs in text
  const flagMatch = combined.match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/);
  if (flagMatch) {
    const chars = [...flagMatch[0]];
    if (chars.length === 2) {
      const a = chars[0].codePointAt(0)! - 127397;
      const b = chars[1].codePointAt(0)! - 127397;
      if (a >= 65 && a <= 90 && b >= 65 && b <= 90) {
        return String.fromCharCode(a, b);
      }
    }
  }

  // 3. Check TLD if host looks like domain
  if (host) {
    const tldMatch = host.toLowerCase().match(/\.([a-z]{2})$/);
    if (tldMatch) {
      const tld = tldMatch[1].toUpperCase();
      if (COUNTRY_MAP.has(tld)) return tld;
    }
  }

  // 4. Keyword matching
  const lower = combined.toLowerCase();
  for (const c of COUNTRY_CATALOG) {
    if (c.code === 'ZZ') continue;
    for (const kw of c.keywords) {
      if (kw.length <= 2) {
        const regex = new RegExp(`(^|[^a-z0-9])${kw}([^a-z0-9]|$)`, 'i');
        if (regex.test(lower)) return c.code;
      } else if (lower.includes(kw)) {
        return c.code;
      }
    }
  }

  return 'ZZ';
}
