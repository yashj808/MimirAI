import { ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAnalyticsConsent } from "@/lib/analytics";
import { DashboardLink } from "./watermelon/gridline-dashboard/components/navigation";

export interface CookieBannerProps {
  onAccept?: () => void;
  onDecline?: () => void;
}

export function CookieBanner({ onAccept, onDecline }: CookieBannerProps = {}) {
  const { consent, acceptAnalytics, declineAnalytics } = useAnalyticsConsent();

  if (consent.status !== "unset") {
    return null;
  }

  const handleAccept = () => {
    acceptAnalytics();
    onAccept?.();
  };

  const handleDecline = () => {
    declineAnalytics();
    onDecline?.();
  };

  return (
    <section
      role="region"
      aria-label="Cookie and analytics preferences"
      data-testid="cookie-banner"
      className="rounded-xl border border-primary/30 bg-card/95 px-3.5 py-2.5 text-card-foreground shadow-sm"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary sm:mt-0">
            <ShieldCheck className="size-4" aria-hidden="true" />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            MimirAI uses an essential session cookie (
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              mimir_sid
            </code>
            ) for squad isolation and stores planner drafts in your browser.
            Allow optional first-party local analytics?{" "}
            <DashboardLink
              href="/privacy"
              className="font-medium text-primary underline underline-offset-4 hover:text-primary/80"
            >
              Privacy Policy
            </DashboardLink>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleDecline}
          >
            Decline Optional
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleAccept}
          >
            Accept Analytics
          </Button>
        </div>
      </div>
    </section>
  );
}
