"use client";

import { useState } from "react";

// A recipe's photo. Renders nothing when there's no photo or it fails to
// load, so a broken link degrades to the plain text layout instead of a
// broken-image icon.
export function RecipePhoto({
  src,
  alt,
  className,
  eager = false,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  eager?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) return null;
  return (
    // Plain <img>: photos come from our own storage bucket and are already
    // web-sized, so next/image's optimizer would only add a remote-host config.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailedSrc(src)}
      className={className}
    />
  );
}
