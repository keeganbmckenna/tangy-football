'use client';

import Image from 'next/image';
import { useState } from 'react';

/** Sleeper's own photos (next.config's remotePatterns): served resized, since a team photo can be a 3 MB original */
const resizable = (url: string) => /^https:\/\/sleepercdn\.com\/(avatars|uploads)\//.test(url);

/** A photo at avatar size: resized when it's Sleeper's, as it is otherwise */
export function AvatarImage({ url, className, onError }: { url: string; className: string; onError: () => void }) {
  if (resizable(url)) return <Image src={url} alt="" width={80} height={80} onError={onError} className={className} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" onError={onError} className={className} />;
}

/** A team's photo, or its initial if there isn't one (or it fails to load) */
export default function TeamAvatar({ url, name, size = 'h-8 w-8' }: { url?: string | null; name: string; size?: string }) {
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return <AvatarImage url={url} onError={() => setFailed(true)} className={`${size} shrink-0 rounded-full object-cover`} />;
  }
  return (
    <div className={`flex ${size} shrink-0 items-center justify-center rounded-full bg-[var(--neutral-bg)] text-xs font-semibold text-[var(--neutral-text)]`}>
      {name.charAt(0)}
    </div>
  );
}
