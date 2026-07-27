"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Code2, Globe } from "lucide-react";
import { InstagramRenderer } from "./InstagramRenderer";
import { YoutubeRenderer } from "./YoutubeRenderer";
import { TwitterRenderer } from "./TwitterRenderer";

interface ActorResultRendererProps {
  actorName?: string;
  data: unknown;
}

export function ActorResultRenderer({ actorName = "", data }: ActorResultRendererProps) {
  const [showRaw, setShowRaw] = useState(false);

  const normalizedActor = (actorName || "").toLowerCase();

  const renderContent = () => {
    if (normalizedActor.includes("instagram")) {
      return <InstagramRenderer data={data} />;
    }
    if (normalizedActor.includes("youtube")) {
      return <YoutubeRenderer data={data} />;
    }
    if (normalizedActor.includes("twitter") || normalizedActor.includes("x")) {
      return <TwitterRenderer data={data} />;
    }

    // Generic Structured Fallback Renderer
    return (
      <div className="rounded-md border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-foreground font-semibold text-xs">
          <Globe className="h-4 w-4 text-primary" />
          <span>Intelligence Payload ({actorName || "Target Actor"})</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs font-mono">
          {data && typeof data === "object" && !Array.isArray(data) ? (
            Object.entries(data as Record<string, unknown>)
              .slice(0, 8)
              .map(([key, val]) => (
                <div key={key} className="rounded bg-muted/40 p-2 border border-border">
                  <span className="text-muted-foreground block text-[10px] uppercase">{key}</span>
                  <span className="text-foreground truncate block font-bold">
                    {typeof val === "object" ? JSON.stringify(val) : String(val)}
                  </span>
                </div>
              ))
          ) : (
            <p className="text-muted-foreground col-span-2">Payload array or plain text content.</p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {renderContent()}

      {/* Collapsible Technical Payload */}
      <div className="rounded-md border border-border bg-card overflow-hidden">
        <button
          onClick={() => setShowRaw(!showRaw)}
          className="w-full flex items-center justify-between p-2.5 bg-muted/30 text-xs font-mono text-muted-foreground hover:text-foreground transition-colors"
        >
          <span className="flex items-center gap-2">
            <Code2 className="h-3.5 w-3.5" /> Raw Technical Payload (JSON)
          </span>
          {showRaw ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
        {showRaw && (
          <div className="p-3 bg-zinc-950 font-mono text-[11px] text-emerald-400 overflow-x-auto max-h-60 border-t border-border">
            <pre>{JSON.stringify(data, null, 2)}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
