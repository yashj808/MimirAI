import { useEffect, useState } from "react";
import type { PlayerOut } from "../types/fpl";

interface PlayerAvatarProps {
  player: Pick<PlayerOut, "web_name" | "position" | "team_short_name" | "photo_code" | "team_code">;
  mode?: "face";
  size?: "sm" | "md" | "lg";
  variant?: "circle" | "cutout";
  className?: string;
}

const SIZE_CLASSES = {
  sm: { box: "h-8 w-8", cutout: "h-10 w-10", fallback: "h-8 w-8" },
  md: { box: "h-12 w-12", cutout: "h-[74px] w-[62px]", fallback: "h-12 w-12" },
  lg: { box: "h-16 w-16", cutout: "h-20 w-16", fallback: "h-16 w-16" },
};

export function getPlayerPhotoUrl(photoCode: number | null | undefined): string | null {
  if (!photoCode) return null;
  return `https://resources.premierleague.com/premierleague25/photos/players/110x140/${photoCode}.png`;
}

export function PlayerAvatar({
  player,
  size = "md",
  variant = "circle",
  className = "",
}: PlayerAvatarProps) {
  const faceUrl = getPlayerPhotoUrl(player.photo_code);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [faceUrl]);

  const dims = SIZE_CLASSES[size];

  if (faceUrl && !imageFailed) {
    if (variant === "cutout") {
      return (
        <div className={`relative flex shrink-0 items-end justify-center ${dims.cutout} ${className}`}>
          <img
            src={faceUrl}
            alt={player.web_name}
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-contain object-bottom drop-shadow-[0_4px_8px_rgba(0,0,0,0.55)]"
          />
        </div>
      );
    }
    return (
      <div
        className={`relative flex shrink-0 items-end justify-center overflow-hidden rounded-full bg-slate-800/70 ring-1 ring-white/15 ${dims.box} ${className}`}
      >
        <img
          src={faceUrl}
          alt={player.web_name}
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center ${
        variant === "cutout" ? dims.cutout : dims.box
      } ${className}`}
      aria-label={`${player.web_name} blank avatar`}
    >
      <div
        className={`flex items-end justify-center overflow-hidden rounded-full bg-black ring-1 ring-white/15 ${dims.fallback}`}
      >
        <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
          <circle cx="32" cy="24" r="11" fill="#18181b" />
          <path d="M14 58 C14 44 22 38 32 38 C42 38 50 44 50 58 Z" fill="#18181b" />
        </svg>
      </div>
    </div>
  );
}
