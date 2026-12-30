import { useEffect, useRef, useState } from 'react';

interface LazyPictureProps {
  /** Content-hashed extension-less base path from `dishImages.ts`, resolved to `.avif` + `.webp`. */
  basePath: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  /** True only for the top 1-3 LCP hero cards (`loading="eager"`, `fetchPriority="high"`). */
  priority?: boolean;
  /** Load immediately without claiming high fetch priority (e.g., small cuisine thumbnails). */
  eager?: boolean;
}

/**
 * Serves AVIF as primary source with automatic WebP fallback.
 * Defers off-screen downloads using IntersectionObserver (220px preload margin),
 * keeps decoding async off the main thread, and handles cached images cleanly.
 */
export function LazyPicture({
  basePath,
  alt,
  width,
  height,
  className = '',
  priority = false,
  eager = false,
}: LazyPictureProps) {
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const shouldLoadNow = priority || eager;
  const [inView, setInView] = useState(
    () => shouldLoadNow || typeof IntersectionObserver === 'undefined',
  );
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(Boolean(imgRef.current?.complete && imgRef.current.naturalWidth > 0));
  }, [basePath]);

  useEffect(() => {
    if (shouldLoadNow || inView) return;
    const node = wrapperRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '220px 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [shouldLoadNow, inView]);

  return (
    <span ref={wrapperRef} className="block h-full w-full">
      {inView ? (
        <picture className="block h-full w-full">
          <source srcSet={`${basePath}.avif`} type="image/avif" />
          <img
            ref={imgRef}
            src={`${basePath}.webp`}
            alt={alt}
            width={width}
            height={height}
            loading={shouldLoadNow ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={priority ? 'high' : eager ? 'auto' : 'low'}
            onLoad={() => setLoaded(true)}
            style={{
              transition:
                'opacity 300ms ease-out, transform 1100ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className={`${className} group-hover:will-change-transform ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </picture>
      ) : null}
    </span>
  );
}
