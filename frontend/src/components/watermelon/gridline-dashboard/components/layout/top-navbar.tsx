import { MoonStar, SunDim } from "lucide-react";

import {
  isKnownDashboardRoute,
  normalizeDashboardPath,
  useDashboardNavigation,
} from "../navigation";
import { MobileNavigation, primaryNavigation } from "./app-sidebar";

type TopbarProps = {
  isDark: boolean;
  onThemeChange: (isDark: boolean) => void;
};

export function TopNavbar({ isDark, onThemeChange }: TopbarProps) {
  const { pathname } = useDashboardNavigation();
  const normalizedPath = normalizeDashboardPath(pathname);
  const matchedNav = primaryNavigation.find((item) => normalizedPath === item.href);
  const activeLabel =
    matchedNav?.shortLabel ??
    (normalizedPath === "/privacy"
      ? "Privacy Policy"
      : isKnownDashboardRoute(normalizedPath)
        ? "Dashboard"
        : "Page Not Found");

  return (
    <header className="fixed left-0 right-0 top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-sidebar-border bg-sidebar px-3 text-sidebar-foreground sm:px-5 md:hidden">
      <div className="flex min-w-0 items-center gap-2.5">
        <MobileNavigation isDark={isDark} onThemeChange={onThemeChange} />
        <span className="truncate text-sm font-semibold">{activeLabel}</span>
      </div>

      <button
        type="button"
        aria-label={`Toggle ${isDark ? "light" : "dark"} mode`}
        onClick={() => onThemeChange(!isDark)}
        className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-sidebar-border/80 bg-muted/40 text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
      >
        {isDark ? (
          <MoonStar aria-hidden="true" className="size-4" strokeWidth={1.6} />
        ) : (
          <SunDim aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
        )}
      </button>
    </header>
  );
}
