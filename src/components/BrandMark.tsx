import {useState} from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({size = 36, className = ''}: BrandMarkProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <div
        style={{width: size, height: size}}
        className={`rounded-xl bg-[#DA3940] flex items-center justify-center text-white font-display font-extrabold tracking-tighter select-none shrink-0 ${className}`}
      >
        <span style={{fontSize: Math.round(size * 0.34)}}>PCK</span>
      </div>
    );
  }

  return (
    <img
      src="/src/assets/images/pck_express_icon_1797365718968.jpg"
      alt="ExPickoVPN PCK"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      style={{width: size, height: size}}
      className={`rounded-xl object-cover shrink-0 ${className}`}
    />
  );
}
