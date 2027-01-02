import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";

type DashboardNavigation = {
  pathname: string;
  navigate: (pathname: string) => void;
};

export const KNOWN_ROUTES = new Set([
  "/",
  "/recommender",
  "/fixtures",
  "/players",
  "/team-insights",
  "/privacy",
]);

export function normalizeDashboardPath(rawPath: string | undefined): string {
  if (!rawPath) return "/";
  const basePath = rawPath.split(/[?#]/)[0]?.trim() ?? "";
  const collapsed = basePath.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  if (!collapsed) return "/";
  return collapsed.startsWith("/") ? collapsed : `/${collapsed}`;
}

export function isKnownDashboardRoute(pathname: string): boolean {
  return KNOWN_ROUTES.has(normalizeDashboardPath(pathname));
}

const DashboardNavigationContext = createContext<DashboardNavigation | null>(
  null,
);

export function DashboardNavigationProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [pathname, setPathname] = useState(() =>
    typeof window !== "undefined"
      ? normalizeDashboardPath(window.location.pathname)
      : "/",
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = () => {
      setPathname(normalizeDashboardPath(window.location.pathname));
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigate = useCallback((targetPath: string) => {
    const nextPath = normalizeDashboardPath(targetPath);
    if (typeof window !== "undefined" && window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    setPathname(nextPath);
  }, []);

  const value = useMemo(
    () => ({ pathname, navigate }),
    [pathname, navigate],
  );

  return (
    <DashboardNavigationContext.Provider value={value}>
      {children}
    </DashboardNavigationContext.Provider>
  );
}

export function useDashboardNavigation() {
  const context = useContext(DashboardNavigationContext);

  if (!context) {
    throw new Error(
      "useDashboardNavigation must be used within DashboardNavigationProvider",
    );
  }

  return context;
}

export function DashboardLink({
  href,
  onClick,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const { navigate } = useDashboardNavigation();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);

    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();
    navigate(href);
  }

  return <a href={href} onClick={handleClick} {...props} />;
}
