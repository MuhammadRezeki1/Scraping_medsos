import React from "react";

export function Footer() {
  return (
    <footer className="w-full border-t border-border bg-card/40 py-4 px-6 mt-auto">
      <div className="mx-auto flex max-w-[1600px] flex-col items-center justify-between gap-2 text-xs text-muted-foreground sm:flex-row">
        <div>
          &copy; {new Date().getFullYear()} O.M.E.G.A Intelligence Platform. All rights reserved.
        </div>
        <div className="flex items-center gap-4">
          <span>Version 1.0.0</span>
          <span>&bull;</span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Environment: Production
          </span>
        </div>
      </div>
    </footer>
  );
}
