import { cn } from "@/lib/utils";

export function Logo({
  showName = false,
  compact = false,
}: {
  showName?: boolean;
  compact?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 40 40"
        fill="none"
        role="img"
        aria-label="MimirAI logo"
        className={cn(
          "shrink-0 rounded-xl border border-primary/35 bg-[#0b191d] text-primary shadow-sm",
          compact ? "size-8" : "size-10",
        )}
      >
        {/* Subtle runic halo */}
        <circle
          cx="20"
          cy="20"
          r="16.5"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="1"
          strokeDasharray="2.5 2.5"
        />

        {/* Curved Norse horns (Mimir silhouette) */}
        <path
          d="M12.5 14.5C9.2 12.6 8.2 8.8 10.6 6.2C11.9 4.8 13.7 4.7 14.8 5.8C13.1 6.7 12.6 8.8 13.9 10.6"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M27.5 14.5C30.8 12.6 31.8 8.8 29.4 6.2C28.1 4.8 26.3 4.7 25.2 5.8C26.9 6.7 27.4 8.8 26.1 10.6"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Head & wise brow */}
        <path
          d="M13 15.5C13 11.4 16.1 8.5 20 8.5C23.9 8.5 27 11.4 27 15.5V20.2C27 22.8 24.4 24.8 20 24.8C15.6 24.8 13 22.8 13 20.2V15.5Z"
          fill="currentColor"
          fillOpacity="0.16"
          stroke="currentColor"
          strokeWidth="1.6"
        />

        {/* Forehead wisdom rune */}
        <path
          d="M20 10.7V13.8M18.6 12.2L20 10.9L21.4 12.2"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Glowing eyes of wisdom */}
        <ellipse cx="16.8" cy="17.2" rx="1.6" ry="1.15" fill="#4edea3" />
        <ellipse cx="23.2" cy="17.2" rx="1.6" ry="1.15" fill="#4edea3" />

        {/* Flowing braided Norse beard */}
        <path
          d="M13.5 21.2C13.5 26.8 16.2 31.6 20 34.8C23.8 31.6 26.5 26.8 26.5 21.2"
          fill="currentColor"
          fillOpacity="0.24"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        {/* Mustache & beard braid lines */}
        <path
          d="M15.8 22.2C17.4 21.2 18.8 21.2 20 22C21.2 21.2 22.6 21.2 24.2 22.2"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M17.8 25.5L20 31.2L22.2 25.5"
          stroke="currentColor"
          strokeOpacity="0.7"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {showName && (
        <span className="text-lg font-semibold tracking-tight">MimirAI</span>
      )}
    </div>
  );
}
