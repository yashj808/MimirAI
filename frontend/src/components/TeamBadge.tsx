import { useEffect, useState } from "react";

interface TeamBadgeProps {
  teamCode: number | null | undefined;
  teamName: string;
  teamShortName: string;
  size?: "sm" | "md";
}

export function getTeamBadgeUrl(teamCode: number | null | undefined): string | null {
  if (teamCode == null || teamCode <= 0) return null;
  return `https://resources.premierleague.com/premierleague/badges/70/t${teamCode}.png`;
}

export function TeamBadge({
  teamCode,
  teamName,
  teamShortName,
  size = "md",
}: TeamBadgeProps) {
  const badgeUrl = getTeamBadgeUrl(teamCode);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [badgeUrl]);

  const boxClass = size === "sm" ? "size-6" : "size-8";
  const imgClass = size === "sm" ? "size-5" : "size-6";

  if (badgeUrl && !imageFailed) {
    return (
      <span
        className={`inline-flex ${boxClass} shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/40 p-0.5`}
      >
        <img
          src={badgeUrl}
          alt={`${teamName} logo`}
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
          className={`${imgClass} object-contain`}
        />
      </span>
    );
  }

  return (
    <span
      className="inline-flex h-7 w-9 shrink-0 items-center justify-center rounded-md border border-border/80 bg-muted/60 px-1 font-mono text-[11px] font-bold tracking-tight text-foreground"
      aria-label={`${teamName} badge`}
    >
      {teamShortName}
    </span>
  );
}
