"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A post thumbnail drawn over its platform tile. When the image can't be shown (an expired CDN link,
 * a hotlink block, a format the browser can't decode) it removes itself, so the tile underneath shows
 * cleanly instead of the browser's broken-image icon.
 *
 * `onError` alone misses images that already failed before React hydrated (server-rendered markup
 * starts loading immediately), so the mount effect also checks `complete && naturalWidth === 0`.
 */
export function ThumbImage({ src }: { src: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);

  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="absolute inset-0 h-full w-full object-cover"
    />
  );
}
