import React from 'react';

interface CardEmblemArtworkProps {
  emblemId: string;
  size?: number;
  className?: string;
}

export const CardEmblemArtwork: React.FC<CardEmblemArtworkProps> = ({
  emblemId,
  size = 44,
  className = '',
}) => {
  switch (emblemId) {
    case 'golden-compass':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          fill="none"
          className={className}
          aria-hidden="true"
        >
          <circle cx="32" cy="32" r="26" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" />
          <circle cx="32" cy="32" r="19" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
          <path d="M32 10L37 29L32 54L27 29L32 10Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.6" />
          <path d="M12 32L32 27L52 32L32 37L12 32Z" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="32" cy="32" r="3.5" fill="currentColor" />
        </svg>
      );
    case 'twin-stars':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          fill="none"
          className={className}
          aria-hidden="true"
        >
          <path
            d="M25 12L28.5 22.5L39 26L28.5 29.5L25 40L21.5 29.5L11 26L21.5 22.5L25 12Z"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path
            d="M44 26L46.4 33.6L54 36L46.4 38.4L44 46L41.6 38.4L34 36L41.6 33.6L44 26Z"
            fill="currentColor"
            fillOpacity="0.28"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path d="M16 49C25 53 39 53 49 48" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 3" />
        </svg>
      );
    case 'heartbloom':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          fill="none"
          className={className}
          aria-hidden="true"
        >
          <path
            d="M32 49C32 49 14 38 14 25C14 19.5 18.4 15 23.8 15C27.4 15 30.3 16.9 32 19.6C33.7 16.9 36.6 15 40.2 15C45.6 15 50 19.5 50 25C50 38 32 49 32 49Z"
            fill="currentColor"
            fillOpacity="0.18"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path d="M18 52C22 46 27 45 32 52C37 45 42 46 46 52" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="32" cy="10" r="2.2" fill="currentColor" />
        </svg>
      );
    case 'keepsake-key':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          fill="none"
          className={className}
          aria-hidden="true"
        >
          <circle cx="23" cy="32" r="11" stroke="currentColor" strokeWidth="2" fill="currentColor" fillOpacity="0.14" />
          <circle cx="23" cy="32" r="4.5" stroke="currentColor" strokeWidth="1.4" />
          <path d="M34 32H54M45 32V40M51 32V38" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M16 14L20 17M48 15L44 18" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'sunrise-crest':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          fill="none"
          className={className}
          aria-hidden="true"
        >
          <path d="M14 42H50" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M20 48H44" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
          <path d="M20 42C20 35.4 25.4 30 32 30C38.6 30 44 35.4 44 42" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.8" />
          <path d="M32 14V22M17 23L22 27M47 23L42 27M11 35H17M47 35H53" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case 'eternal-knot':
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 64 64"
          fill="none"
          className={className}
          aria-hidden="true"
        >
          <rect
            x="16"
            y="16"
            width="32"
            height="32"
            rx="10"
            transform="rotate(45 32 32)"
            stroke="currentColor"
            strokeWidth="1.8"
            fill="currentColor"
            fillOpacity="0.12"
          />
          <circle cx="32" cy="32" r="16" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3" />
          <circle cx="32" cy="32" r="4" fill="currentColor" />
        </svg>
      );
  }
};

export const FriendshipIllustrationDivider: React.FC<{ variant: number }> = ({ variant }) => {
  const v = ((variant % 4) + 4) % 4;
  if (v === 1) {
    return (
      <svg width="160" height="22" viewBox="0 0 160 22" fill="none" className="keepsake-illus-svg" aria-hidden="true">
        <path d="M8 11H58M102 11H152" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.6" />
        <path d="M68 11C73 4 80 4 80 11C80 4 87 4 92 11C87 18 80 18 80 11C80 18 73 18 68 11Z" stroke="currentColor" strokeWidth="1.4" fill="currentColor" fillOpacity="0.16" />
      </svg>
    );
  }
  if (v === 2) {
    return (
      <svg width="160" height="22" viewBox="0 0 160 22" fill="none" className="keepsake-illus-svg" aria-hidden="true">
        <path d="M12 11C34 5 46 17 66 11M94 11C114 17 126 5 148 11" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.65" />
        <path d="M80 4L82.2 9.2L87.5 11L82.2 12.8L80 18L77.8 12.8L72.5 11L77.8 9.2L80 4Z" fill="currentColor" />
      </svg>
    );
  }
  if (v === 3) {
    return (
      <svg width="160" height="22" viewBox="0 0 160 22" fill="none" className="keepsake-illus-svg" aria-hidden="true">
        <path d="M10 11H62M98 11H150" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.65" />
        <circle cx="72" cy="11" r="2.5" fill="currentColor" opacity="0.65" />
        <path d="M80 17C80 17 74 13 74 9.5C74 7.5 75.5 6 77.3 6C78.6 6 79.5 6.7 80 7.6C80.5 6.7 81.4 6 82.7 6C84.5 6 86 7.5 86 9.5C86 13 80 17 80 17Z" fill="currentColor" />
        <circle cx="88" cy="11" r="2.5" fill="currentColor" opacity="0.65" />
      </svg>
    );
  }
  return (
    <svg width="160" height="22" viewBox="0 0 160 22" fill="none" className="keepsake-illus-svg" aria-hidden="true">
      <path d="M10 11H60M100 11H150" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.6" />
      <path d="M68 11C72 6 76 6 80 11C84 6 88 6 92 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="80" cy="11" r="2.8" fill="currentColor" />
    </svg>
  );
};
