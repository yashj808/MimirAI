import { ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface MobileStickyCtaProps {
  pathname: string;
  hasSquad: boolean;
  isOverlayOpen: boolean;
  onSyncSquad: () => void;
  onOpenRecommender: () => void;
}

const PLANNER_ROUTES = new Set([
  "/",
  "/recommender",
  "/fixtures",
  "/players",
  "/team-insights",
]);

export function MobileStickyCta({
  pathname,
  hasSquad,
  isOverlayOpen,
  onSyncSquad,
  onOpenRecommender,
}: MobileStickyCtaProps) {
  if (isOverlayOpen) return null;
  if (pathname === "/privacy" || !PLANNER_ROUTES.has(pathname)) return null;
  if (pathname === "/recommender" && hasSquad) return null;

  return (
    <div
      role="region"
      aria-label="Quick planning actions"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-sidebar/95 px-3 py-2.5 backdrop-blur-md md:hidden"
    >
      {!hasSquad ? (
        <div className="mx-auto flex max-w-lg items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="min-w-0 flex-1"
            onClick={onSyncSquad}
          >
            Sync FPL Squad
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={onOpenRecommender}
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            Recommender
          </Button>
        </div>
      ) : (
        <div className="mx-auto flex max-w-lg items-center">
          <Button
            type="button"
            size="sm"
            className="w-full"
            onClick={onOpenRecommender}
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            Open Recommender
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
