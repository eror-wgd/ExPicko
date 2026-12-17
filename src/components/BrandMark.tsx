import type {AppIconId} from '../types/vpn.ts';
import {getAppIconOption} from '../utils/themes.ts';

interface BrandMarkProps {
  size?: number;
  iconId?: AppIconId;
  className?: string;
}

export function BrandMark({size = 36, iconId = 'original', className = ''}: BrandMarkProps) {
  const icon = getAppIconOption(iconId);

  return (
    <img
      src={icon.src}
      alt="ExPickoVPN"
      width={size}
      height={size}
      draggable={false}
      style={{width: size, height: size}}
      className={`rounded-xl shrink-0 object-cover shadow-sm select-none ${className}`}
    />
  );
}
