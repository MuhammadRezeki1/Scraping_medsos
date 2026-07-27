"use client";

import React from "react";
import { Search, Filter, ArrowUpDown } from "lucide-react";

export interface FilterState {
  keyword: string;
  platform: string;
  sortBy: "engagement" | "likes" | "newest" | "oldest";
}

interface SourceFilterProps {
  filters: FilterState;
  onFilterChange: (filters: FilterState) => void;
  availablePlatforms: string[];
}

export function SourceFilter({
  filters,
  onFilterChange,
  availablePlatforms = [],
}: SourceFilterProps) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
      {/* Search Input */}
      <div className="relative flex-1 min-w-[200px]">
        <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          value={filters.keyword}
          onChange={(e) => onFilterChange({ ...filters, keyword: e.target.value })}
          placeholder="Filter postingan & komentar..."
          className="h-8 w-full rounded border border-input bg-background pl-8 pr-3 font-sans text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
        />
      </div>

      {/* Selectors */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Platform Dropdown */}
        <div className="flex items-center gap-1.5 rounded border border-input bg-background px-2.5 h-8">
          <Filter className="h-3 w-3 text-muted-foreground" />
          <select
            value={filters.platform}
            onChange={(e) => onFilterChange({ ...filters, platform: e.target.value })}
            className="bg-transparent font-mono text-xs text-foreground uppercase focus:outline-none cursor-pointer"
          >
            <option value="">Semua Platform</option>
            {availablePlatforms.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        {/* Sort Dropdown */}
        <div className="flex items-center gap-1.5 rounded border border-input bg-background px-2.5 h-8">
          <ArrowUpDown className="h-3 w-3 text-muted-foreground" />
          <select
            value={filters.sortBy}
            onChange={(e) =>
              onFilterChange({
                ...filters,
                sortBy: e.target.value as FilterState["sortBy"],
              })
            }
            className="bg-transparent font-mono text-xs text-foreground focus:outline-none cursor-pointer"
          >
            <option value="engagement">Sort: Engagement</option>
            <option value="likes">Sort: Most Liked</option>
            <option value="newest">Sort: Newest</option>
            <option value="oldest">Sort: Oldest</option>
          </select>
        </div>
      </div>
    </div>
  );
}
