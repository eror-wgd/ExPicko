import type {SubscriptionItem} from '../types/vpn.ts';

export function formatTrafficHuman(bytes: number | undefined, lang: string): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return lang === 'fa' ? 'نامشخص' : '—';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

export function formatRemainingTime(expireTimestampSec: number | undefined, lang: string): string {
  if (expireTimestampSec === undefined || !Number.isFinite(expireTimestampSec)) {
    return lang === 'fa' ? 'نامشخص' : '—';
  }
  if (expireTimestampSec <= 0) {
    return lang === 'fa' ? 'نامحدود' : 'Unlimited';
  }
  const msLeft = expireTimestampSec * 1000 - Date.now();
  if (msLeft <= 0) {
    return lang === 'fa' ? 'منقضی شده' : 'Expired';
  }
  const totalHours = Math.floor(msLeft / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;

  if (days >= 365) {
    const years = Math.floor(days / 365);
    const remDays = days % 365;
    return lang === 'fa'
      ? remDays > 0
        ? `${years} سال و ${remDays} روز`
        : `${years} سال`
      : remDays > 0
        ? `${years}y ${remDays}d`
        : `${years}y`;
  }
  if (days >= 1) {
    return lang === 'fa' ? `${days} روز` : hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  const mins = Math.max(1, Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60)));
  if (hours >= 1) {
    return lang === 'fa' ? `${hours} ساعت` : `${hours}h ${mins}m`;
  }
  return lang === 'fa' ? `${mins} دقیقه` : `${mins}m`;
}

export interface FormattedSubscriptionMeta {
  hasTraffic: boolean;
  hasExpiry: boolean;
  usedText: string;
  remainingText: string;
  totalText: string;
  timeText: string;
  usedPercent: number | null;
  compactSummary: string;
}

export function formatSubscriptionMeta(
  sub: Pick<SubscriptionItem, 'uploadBytes' | 'downloadBytes' | 'totalBytes' | 'expireTimestamp'>,
  lang: string
): FormattedSubscriptionMeta {
  const hasUsed =
    typeof sub.uploadBytes === 'number' || typeof sub.downloadBytes === 'number';
  const usedBytes = (sub.uploadBytes ?? 0) + (sub.downloadBytes ?? 0);
  const hasTotal = typeof sub.totalBytes === 'number' && sub.totalBytes > 0;
  const hasTraffic = hasUsed || hasTotal;

  const remainingBytes = hasTotal
    ? Math.max(0, sub.totalBytes! - usedBytes)
    : undefined;

  const usedText = hasUsed ? formatTrafficHuman(usedBytes, lang) : '—';
  const totalText = hasTotal
    ? formatTrafficHuman(sub.totalBytes, lang)
    : lang === 'fa'
      ? 'نامحدود'
      : 'Unlimited';
  const remainingText = hasTotal
    ? formatTrafficHuman(remainingBytes, lang)
    : lang === 'fa'
      ? 'نامحدود'
      : 'Unlimited';

  const hasExpiry = typeof sub.expireTimestamp === 'number';
  const timeText = hasExpiry ? formatRemainingTime(sub.expireTimestamp, lang) : '—';

  const usedPercent =
    hasTotal && sub.totalBytes! > 0
      ? Math.min(100, Math.max(0, Math.round((usedBytes / sub.totalBytes!) * 100)))
      : null;

  const parts: string[] = [];
  if (hasUsed) {
    parts.push(lang === 'fa' ? `مصرف: ${usedText}` : `Used: ${usedText}`);
  }
  if (hasTotal) {
    parts.push(lang === 'fa' ? `باقی: ${remainingText}` : `Left: ${remainingText}`);
  }
  if (hasExpiry) {
    parts.push(timeText);
  }

  return {
    hasTraffic,
    hasExpiry,
    usedText,
    remainingText,
    totalText,
    timeText,
    usedPercent,
    compactSummary: parts.join(' · '),
  };
}
