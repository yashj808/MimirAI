import {
  BarChart3,
  ChevronLeft,
  House,
  MoonStar,
  Sparkles,
  SunDim,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import { useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { SidebarToggleIcon } from "../../assets/icons";
import { Logo } from "../../assets/logo";
import { DashboardLink } from "../navigation";
import {
  SidebarNavigationItem,
  type NavigationItem,
} from "./sidebar-navigation-item";

export const primaryNavigation: NavigationItem[] = [
  { href: "/", label: "Squad & Transfer Planner", shortLabel: "Planner", icon: House },
  {
    href: "/recommender",
    label: "Transfer Recommender (AI)",
    shortLabel: "Recommender",
    icon: Sparkles,
  },
  {
    href: "/fixtures",
    label: "Full-Season Fixtures (GW1-GW38)",
    shortLabel: "Fixtures",
    icon: TrendingUp,
  },
  {
    href: "/players",
    label: "Player Pool & Insights",
    shortLabel: "Players",
    icon: UsersRound,
  },
  {
    href: "/team-insights",
    label: "Team Insights",
    shortLabel: "Team Insights",
    icon: BarChart3,
  },
];

type ThemeProps = {
  isDark: boolean;
  onThemeChange: (isDark: boolean) => void;
};

export function AppSidebar({ isDark, onThemeChange }: ThemeProps) {
  const nextModeLabel = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <aside
      aria-label="Primary navigation"
      className="fixed inset-y-0 left-0 z-30 hidden w-17 flex-col items-center justify-between border-r border-sidebar-border bg-sidebar px-2.5 py-4 text-sidebar-foreground md:flex"
    >
      <div className="flex w-full flex-col items-center gap-5">
        <div className="flex w-full justify-center border-b border-sidebar-border pb-4">
          <DashboardLink
            href="/"
            aria-label="Go to home page"
            className="rounded-xl transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar"
          >
            <Logo />
          </DashboardLink>
        </div>

        <nav className="flex flex-col items-center gap-4">
          {primaryNavigation.map((item) => (
            <SidebarNavigationItem key={item.href} item={item} />
          ))}
        </nav>
      </div>

      <div className="flex w-full flex-col items-center border-t border-sidebar-border pt-3">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                role="switch"
                aria-checked={isDark}
                aria-label={nextModeLabel}
                onClick={() => onThemeChange(!isDark)}
                className="flex size-10 items-center justify-center rounded-xl border border-sidebar-border/80 bg-muted/40 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/80 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {isDark ? (
                  <MoonStar aria-hidden="true" className="size-4.5" strokeWidth={1.6} />
                ) : (
                  <SunDim aria-hidden="true" className="size-5" strokeWidth={1.6} />
                )}
              </button>
            }
          />
          <TooltipContent side="right" sideOffset={10}>
            {isDark ? "Dark mode (click for light)" : "Light mode (click for dark)"}
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}

export function MobileNavigation({ isDark, onThemeChange }: ThemeProps) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label="Open navigation menu"
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-lg" }),
          "text-foreground md:hidden",
        )}
      >
        <SidebarToggleIcon aria-hidden="true" className="size-5" />
      </SheetTrigger>

      <SheetContent
        side="left"
        showCloseButton={false}
        className="w-4/5 gap-0 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground sm:max-w-xs"
      >
        <SheetHeader className="flex-row items-center justify-between gap-3 border-b border-sidebar-border">
          <SheetTitle>
            <DashboardLink
              href="/"
              onClick={() => setOpen(false)}
              aria-label="Go to home page"
              className="inline-flex rounded-xl transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar"
            >
              <Logo showName compact />
            </DashboardLink>
          </SheetTitle>
          <SheetClose
            aria-label="Close navigation menu"
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon-lg" }),
              "text-muted-foreground",
            )}
          >
            <ChevronLeft aria-hidden="true" className="size-6" />
          </SheetClose>
          <SheetDescription className="sr-only">
            Navigate between dashboard pages
          </SheetDescription>
        </SheetHeader>

        <nav className="flex flex-col gap-1 p-3">
          {primaryNavigation.map((item) => (
            <SidebarNavigationItem
              key={item.href}
              item={item}
              showLabel
              onNavigate={() => setOpen(false)}
            />
          ))}
        </nav>

        <SheetFooter className="border-t border-sidebar-border">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium">
              {isDark ? (
                <MoonStar aria-hidden="true" className="size-4" />
              ) : (
                <SunDim aria-hidden="true" className="size-4.5" />
              )}
              <span>{isDark ? "Dark Mode" : "Light Mode"}</span>
            </div>
            <Switch
              checked={isDark}
              onCheckedChange={onThemeChange}
              aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
              className="data-unchecked:bg-muted"
            />
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
