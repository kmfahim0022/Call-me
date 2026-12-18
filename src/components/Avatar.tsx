import React, { useState } from 'react';
import { PresenceStatus } from '../types';
import { getInitials } from '../utils/format';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: PresenceStatus;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-8 h-8 text-xs',
  sm: 'w-10 h-10 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-28 h-28 text-3xl',
};

const STATUS_DOT = {
  online: 'bg-emerald-500',
  busy: 'bg-red-500',
  dnd: 'bg-amber-500',
  offline: 'bg-zinc-500',
};

export const Avatar: React.FC<AvatarProps> = ({
  src,
  name,
  size = 'md',
  status,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      {src && !imgError ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`${SIZE_MAP[size]} rounded-full object-cover bg-zinc-200 dark:bg-zinc-800 border border-black/10 dark:border-white/10`}
        />
      ) : (
        <div
          aria-label={name}
          className={`${SIZE_MAP[size]} rounded-full flex items-center justify-center font-display font-semibold bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100 border border-black/10 dark:border-white/10 select-none`}
        >
          {getInitials(name)}
        </div>
      )}
      {status && status !== 'offline' && (
        <span
          title={status === 'dnd' ? 'Do Not Disturb' : status}
          className={`absolute bottom-0 right-0 block h-3 w-3 rounded-full ring-2 ring-white dark:ring-[#111114] ${STATUS_DOT[status]}`}
        />
      )}
    </div>
  );
};
