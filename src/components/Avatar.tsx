import { useEffect, useState } from 'react';
import type { AvatarId, NeutralAvatarId } from '../game/types';

// Strictly neutral Noir character portraits — zero Mafia game roles in registration or profile
export const AVATAR_OPTIONS: Array<{ id: NeutralAvatarId; label: string; image?: string }> = [
  { id: 'elder', label: 'Oqsoqol', image: '/src/assets/images/avatar_don_1798052182094.jpg' },
  { id: 'investigator', label: 'Izquvar', image: '/src/assets/images/avatar_komissar_1798052182466.jpg' },
  { id: 'healer', label: 'Tabib', image: '/src/assets/images/avatar_doktor_1798052183554.jpg' },
  { id: 'patroness', label: 'Ziyoli', image: '/src/assets/images/avatar_mashuqa_1798052182921.jpg' },
  { id: 'stranger', label: 'Sayyoh', image: '/src/assets/images/avatar_manyak_1798052183129.jpg' },
];

const LEGACY_IMAGE_MAP: Record<string, string> = {
  elder: '/src/assets/images/avatar_don_1798052182094.jpg',
  don: '/src/assets/images/avatar_don_1798052182094.jpg',
  investigator: '/src/assets/images/avatar_komissar_1798052182466.jpg',
  komissar: '/src/assets/images/avatar_komissar_1798052182466.jpg',
  healer: '/src/assets/images/avatar_doktor_1798052183554.jpg',
  doktor: '/src/assets/images/avatar_doktor_1798052183554.jpg',
  patroness: '/src/assets/images/avatar_mashuqa_1798052182921.jpg',
  mashuqa: '/src/assets/images/avatar_mashuqa_1798052182921.jpg',
  stranger: '/src/assets/images/avatar_manyak_1798052183129.jpg',
  manyak: '/src/assets/images/avatar_manyak_1798052183129.jpg',
};

export function resolveAvatarImage(avatarId: AvatarId, avatarUrl?: string | null): string | undefined {
  if (avatarUrl) {
    if (avatarUrl.startsWith('/api/avatars/')) {
      return avatarUrl;
    }
    try {
      const parsed = new URL(avatarUrl);
      if (
        parsed.protocol === 'https:' &&
        !(
          parsed.hostname.toLowerCase() === 'api.telegram.org' &&
          parsed.pathname.toLowerCase().includes('/file/bot')
        )
      ) {
        return parsed.toString();
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return LEGACY_IMAGE_MAP[avatarId];
}

export function Avatar({
  avatarId,
  avatarUrl,
  username,
  size = 'md',
  dimmed = false,
  frameClass,
  frameAssetUrl,
}: {
  avatarId: AvatarId;
  avatarUrl?: string | null;
  username: string;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'fill';
  dimmed?: boolean;
  frameClass?: string | null;
  frameAssetUrl?: string | null;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [frameFailed, setFrameFailed] = useState(false);
  const imageSrc = resolveAvatarImage(avatarId, avatarUrl);

  useEffect(() => {
    setImgFailed(false);
  }, [imageSrc]);

  useEffect(() => {
    setFrameFailed(false);
  }, [frameAssetUrl]);

  const isFill = size === 'fill';
  const dims = isFill
    ? 'w-full h-full'
    : size === 'sm'
      ? 'w-9 h-9 text-xs'
      : size === 'lg'
        ? 'w-14 h-14 text-base'
        : size === 'xl'
          ? 'w-20 h-20 text-xl'
          : 'w-11 h-11 text-sm';

  const innerContent = (
    <div
      className={`${frameClass && !isFill ? 'w-full h-full' : dims} relative shrink-0 overflow-hidden ${
        isFill
          ? 'rounded-none border-0'
          : frameClass
            ? 'rounded-full border border-black/40'
            : 'rounded-full border border-[#C7A66A]/65 shadow-sm'
      } bg-[#0B100E] flex items-center justify-center transition-opacity duration-200 ${
        dimmed ? 'grayscale opacity-50' : ''
      }`}
    >
      {imageSrc && !imgFailed ? (
        <img
          src={imageSrc}
          alt={username}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <svg viewBox="0 0 48 48" className="w-full h-full" aria-hidden="true">
          <defs>
            <radialGradient id={`g-${avatarId}`} cx="50%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#1D6B4C" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#0B100E" />
            </radialGradient>
          </defs>
          <rect width="48" height="48" fill={`url(#g-${avatarId})`} />
          {avatarId === 'lady' ? (
            <>
              <circle cx="24" cy="18" r="7.5" fill="#C7A66A" fillOpacity="0.88" />
              <path d="M11 43 C11 31, 37 31, 37 43" fill="#C7A66A" fillOpacity="0.72" />
              <path d="M17 14 Q24 9 31 14" stroke="#E2C58D" strokeWidth="1.5" fill="none" />
            </>
          ) : avatarId === 'detective' ? (
            <>
              <path d="M12 16 L36 16 L31 10 L17 10 Z" fill="#C7A66A" />
              <rect x="9" y="15.5" width="30" height="2.2" rx="1" fill="#E2C58D" />
              <circle cx="24" cy="23" r="6" fill="#E9E0CE" fillOpacity="0.85" />
              <path d="M11 44 L16 32 L32 32 L37 44 Z" fill="#C7A66A" fillOpacity="0.7" />
            </>
          ) : (
            <>
              <circle cx="24" cy="18" r="7" fill="#E2C58D" fillOpacity="0.85" />
              <path d="M11 44 C12 31, 36 31, 37 44 Z" fill="#C7A66A" fillOpacity="0.75" />
              <path d="M21 31 L24 36 L27 31" stroke="#0B100E" strokeWidth="1.8" fill="none" />
            </>
          )}
        </svg>
      )}
    </div>
  );

  if (isFill) {
    return innerContent;
  }

  if (frameClass || (frameAssetUrl && !frameFailed)) {
    return (
      <div className={`${dims} relative shrink-0 rounded-full ${frameClass || 'p-[2px]'}`}>
        {innerContent}
        {frameAssetUrl && !frameFailed && (
          <img
            src={frameAssetUrl}
            alt=""
            aria-hidden="true"
            onError={() => setFrameFailed(true)}
            className="pointer-events-none absolute -inset-1.5 w-[calc(100%+12px)] h-[calc(100%+12px)] object-contain z-10"
          />
        )}
      </div>
    );
  }

  return innerContent;
}
