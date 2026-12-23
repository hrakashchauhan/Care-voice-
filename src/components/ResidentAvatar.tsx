import { useEffect, useState } from "react";

interface ResidentAvatarProps {
  src: string;
  name: string;
  alt: string;
  className?: string;
  fallbackTextClass?: string;
}

export function ResidentAvatar({
  src,
  name,
  alt,
  className = "w-full h-full object-cover",
  fallbackTextClass = "text-[22px]",
}: ResidentAvatarProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (hasError || !src) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`bg-primary-container text-primary border border-outline flex items-center justify-center font-headline font-medium select-none ${className}`}
      >
        <span className={fallbackTextClass}>
          {(name || "R").slice(0, 1).toUpperCase()}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={className}
    />
  );
}
