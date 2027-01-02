import { useEffect, useState, type ReactNode } from "react";

import { TooltipProvider } from "@/components/ui/tooltip";

import { AppSidebar } from "./app-sidebar";
import { TopNavbar } from "./top-navbar";

function getInitialIsDark(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem("theme") !== "light";
  } catch {
    return true;
  }
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const [isDark, setIsDark] = useState<boolean>(getInitialIsDark);

  useEffect(() => {
    const root = document.documentElement;
    const initialDark = getInitialIsDark();
    root.classList.toggle("dark", initialDark);

    const syncTheme = () => setIsDark(root.classList.contains("dark"));
    const observer = new MutationObserver(syncTheme);

    syncTheme();
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => observer.disconnect();
  }, []);

  function handleThemeChange(dark: boolean) {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // Ignore storage errors in restricted environments
    }
    setIsDark(dark);
  }

  return (
    <TooltipProvider>
      <div className="gridline-dashboard relative min-h-screen overflow-x-clip">
        <AppSidebar isDark={isDark} onThemeChange={handleThemeChange} />
        <TopNavbar isDark={isDark} onThemeChange={handleThemeChange} />

        <main
          aria-label="Page content"
          className="min-h-screen overflow-x-clip pt-14 pb-24 md:pt-0 md:pb-4 md:pl-17"
        >
          {children}
        </main>
      </div>
    </TooltipProvider>
  );
}
