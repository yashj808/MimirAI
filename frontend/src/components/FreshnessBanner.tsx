import type { MetaResponse } from "../types/fpl";

interface FreshnessBannerProps {
  meta: MetaResponse;
  compact?: boolean;
}

export function FreshnessBanner({ meta, compact = false }: FreshnessBannerProps) {
  const formattedTime = meta.data_as_of
    ? new Date(meta.data_as_of).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "No snapshot";

  if (compact) {
    return (
      <section
        aria-label="Data freshness"
        className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-muted-foreground"
      >
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${
            meta.is_stale
              ? "text-amber-600 dark:text-amber-400"
              : "text-emerald-600 dark:text-emerald-400"
          }`}
        >
          <span
            className={`size-1.5 rounded-full ${
              meta.is_stale ? "bg-amber-500" : "bg-emerald-500"
            }`}
          />
          {meta.is_stale ? "Stale / Cached Data" : "Data Fresh"}
        </span>
        <span aria-hidden="true">·</span>
        <span>
          Synced <strong className="font-medium text-foreground/80">{formattedTime}</strong>
        </span>
        {meta.is_stale && meta.stale_reason && (
          <p className="w-full text-[11px] text-amber-700 dark:text-amber-400" role="status">
            Notice: {meta.stale_reason} Showing the last valid snapshot without fabricating values.
          </p>
        )}
      </section>
    );
  }

  return (
    <section
      aria-label="Data freshness"
      className={`rounded-xl border px-3.5 py-2 ${
        meta.is_stale
          ? "border-amber-500/50 bg-amber-500/8"
          : "border-border/70 bg-card/60"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
              meta.is_stale
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                meta.is_stale ? "bg-amber-500" : "bg-emerald-500"
              }`}
            />
            {meta.is_stale ? "Stale / Cached Data" : "Data Fresh"}
          </span>
          <span className="font-mono text-muted-foreground">
            Season <strong className="text-foreground">{meta.season}</strong> · GW
            <strong className="text-foreground">{meta.current_gameweek ?? "—"}</strong> →{" "}
            <strong className="text-primary">GW{meta.next_gameweek ?? "—"}</strong> · Synced{" "}
            <strong className="text-foreground">{formattedTime}</strong>
          </span>
        </div>
      </div>
      {meta.is_stale && meta.stale_reason && (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400" role="status">
          Notice: {meta.stale_reason} Showing the last valid snapshot without fabricating values.
        </p>
      )}
    </section>
  );
}
