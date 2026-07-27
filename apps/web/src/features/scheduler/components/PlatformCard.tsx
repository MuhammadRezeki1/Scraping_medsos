"use client";

import React from "react";
import type { SourcePlatform } from "@sios/engine-contracts";
import { Newspaper, CheckCircle2 } from "lucide-react";

interface PlatformCardProps {
  platform: SourcePlatform;
  label: string;
  selected: boolean;
  onToggle: () => void;
  disabled?: boolean | undefined;
}

export function PlatformCard({
  platform,
  label,
  selected,
  onToggle,
  disabled = false,
}: PlatformCardProps) {
  const platformIcons: Record<string, React.ReactNode> = {
    instagram: (
      <svg className="h-6 w-6 fill-current text-pink-500" viewBox="0 0 24 24">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
      </svg>
    ),
    tiktok: (
      <svg className="h-6 w-6 fill-current text-teal-400" viewBox="0 0 24 24">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.29 0 .56.04.82.12V9.4a6.33 6.33 0 0 0-1-.08A6.34 6.34 0 0 0 3 15.66a6.34 6.34 0 0 0 10.86 4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.15z" />
      </svg>
    ),
    twitter: (
      <svg className="h-5 w-5 fill-current text-foreground" viewBox="0 0 24 24">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
    news: <Newspaper className="h-6 w-6 text-emerald-500" />,
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      className={`group relative flex items-center justify-between rounded-xl border p-4 transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring select-none ${
        disabled
          ? "opacity-50 cursor-not-allowed border-border bg-muted/20"
          : selected
          ? "border-primary bg-primary/5 shadow-xs"
          : "border-border bg-card hover:bg-muted/40 hover:border-primary/40"
      }`}
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted/60 border border-border">
          {platformIcons[platform] || <Newspaper className="h-6 w-6 text-primary" />}
        </div>
        <div className="text-left">
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
            {label}
          </p>
          <p className="font-mono text-[10px] text-muted-foreground mt-0.5">
            {selected ? "Aktif" : "Nonaktif"}
          </p>
        </div>
      </div>

      <div
        className={`flex h-5 w-5 items-center justify-center rounded-full border transition-all ${
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-muted"
        }`}
      >
        {selected && <CheckCircle2 className="h-3.5 w-3.5" />}
      </div>
    </button>
  );
}
