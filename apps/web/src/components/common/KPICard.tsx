import React from "react";
import { Card, CardContent } from "../ui/card";
import { Badge } from "../ui/badge";
import { TrendingUp, TrendingDown } from "lucide-react";

interface KPICardProps {
  title: string;
  value: string | number;
  change?: string | number;
  isPositive?: boolean;
  changePeriod?: string;
  icon: React.ReactNode;
  onClick?: () => void;
}

export function KPICard({
  title,
  value,
  change,
  isPositive = true,
  changePeriod = "vs last week",
  icon,
  onClick,
}: KPICardProps) {
  return (
    <Card
      onClick={onClick}
      className={`hover:border-primary/50 hover:shadow-md transition-all ${
        onClick ? "cursor-pointer active:scale-[0.99]" : ""
      }`}
    >
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">{title}</span>
          <div className="rounded-lg bg-primary/10 p-2 text-primary">{icon}</div>
        </div>

        <div className="mt-3 flex items-baseline justify-between">
          <span className="text-2xl font-bold text-foreground">{value}</span>

          {change !== undefined && (
            <Badge variant={isPositive ? "success" : "destructive"} className="gap-1 text-[11px] font-semibold">
              {isPositive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
              {change}
            </Badge>
          )}
        </div>

        {change !== undefined && changePeriod && (
          <p className="text-[10px] text-muted-foreground mt-1.5">{changePeriod}</p>
        )}
      </CardContent>
    </Card>
  );
}
