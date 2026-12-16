interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({size = 36, className = ''}: BrandMarkProps) {
  const gradId = `expicko_bg_${size}`;
  const shieldGradId = `expicko_shield_${size}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 108 108"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="ExPickoVPN"
      className={`rounded-xl shrink-0 shadow-sm ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="108" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#06080E" />
          <stop offset="55%" stopColor="#0D1326" />
          <stop offset="100%" stopColor="#191032" />
        </linearGradient>
        <linearGradient id={shieldGradId} x1="35" y1="26" x2="73" y2="81" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>

      <rect width="108" height="108" rx="24" fill={`url(#${gradId})`} />
      <circle cx="88" cy="18" r="28" fill="#3B82F6" fillOpacity="0.22" />
      <circle cx="20" cy="90" r="28" fill="#8B5CF6" fillOpacity="0.22" />

      {/* Outer crisp white shield */}
      <path
        d="M54 21L78 31.5V52.5C78 68.8 67.8 81.8 54 87C40.2 81.8 30 68.8 30 52.5V31.5L54 21Z"
        fill="#FFFFFF"
      />
      {/* Inner blue-purple shield */}
      <path
        d="M54 26.2L73 34.5V52.2C73 65.7 64.9 76.5 54 81.2C43.1 76.5 35 65.7 35 52.2V34.5L54 26.2Z"
        fill={`url(#${shieldGradId})`}
      />
      {/* White geometric tunnel arc + node */}
      <path
        d="M43.5 52C43.5 46.2 48.2 41.5 54 41.5C59.8 41.5 64.5 46.2 64.5 52C64.5 57.8 59.8 62.5 54 62.5"
        stroke="#FFFFFF"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      <circle cx="54" cy="52" r="4.5" fill="#FFFFFF" />
      <path
        d="M54 56.5V67"
        stroke="#FFFFFF"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
