"use client";

import {
  BellRing,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
} from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useAlertActions, useAlerts } from "../hooks/useAlerts";
import type { CreateAlertRuleInput } from "../types/alert.types";

const PAGE_SIZE = 10;

function severityVariant(severity: string) {
  if (severity === "CRITICAL" || severity === "HIGH") return "destructive";
  if (severity === "MEDIUM") return "warning";
  return "info";
}

export function AlertView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can } = usePermission();
  const { alerts, rules } = useAlerts(activeWorkspaceId);
  const actions = useAlertActions(activeWorkspaceId ?? "");
  const [view, setView] = useState<"alerts" | "rules">("alerts");
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("ALL");
  const [page, setPage] = useState(1);
  const [showRule, setShowRule] = useState(false);
  const [rule, setRule] = useState<CreateAlertRuleInput>({
    name: "",
    source: "engine",
    metric: "health",
    operator: "EQ",
    severity: "HIGH",
  });

  const filtered = useMemo(
    () =>
      (alerts.data ?? []).filter(
        (alert) =>
          (severity === "ALL" || alert.severity === severity) &&
          `${alert.title} ${alert.source}`
            .toLowerCase()
            .includes(search.toLowerCase()),
      ),
    [alerts.data, search, severity],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (!activeWorkspaceId || alerts.isLoading || rules.isLoading) return <LoadingState />;
  if (alerts.isError || rules.isError) {
    return (
      <ErrorAlert
        title="Alert tidak dapat dimuat"
        message={alerts.error?.message ?? rules.error?.message ?? "Unknown error"}
        onRetry={() => {
          alerts.refetch();
          rules.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-4">
        <Button size="sm" variant={view === "alerts" ? "default" : "outline"} onClick={() => setView("alerts")}>
          Alerts
        </Button>
        <Button size="sm" variant={view === "rules" ? "default" : "outline"} onClick={() => setView("rules")}>
          Rules
        </Button>
        {view === "rules" && can("alert.rule.manage") && (
          <Button size="sm" className="ml-auto gap-2" onClick={() => setShowRule((value) => !value)}>
            <Plus className="h-4 w-4" />
            Rule
          </Button>
        )}
      </div>

      {showRule && view === "rules" && (
        <div className="grid gap-2 border-b border-border pb-4 md:grid-cols-6">
          <Input value={rule.name} onChange={(event) => setRule({ ...rule, name: event.target.value })} placeholder="Rule name" />
          <Input value={rule.source} onChange={(event) => setRule({ ...rule, source: event.target.value })} placeholder="Source" />
          <Input value={rule.metric} onChange={(event) => setRule({ ...rule, metric: event.target.value })} placeholder="Metric" />
          <select value={rule.operator} onChange={(event) => setRule({ ...rule, operator: event.target.value })} className="h-9 rounded-md border border-input bg-background px-3 text-xs">
            <option value="EQ">Equals</option>
            <option value="GT">Greater than</option>
            <option value="GTE">Greater/equal</option>
          </select>
          <Input
            type="number"
            value={rule.threshold ?? ""}
            onChange={(event) => {
              const baseRule: CreateAlertRuleInput = {
                name: rule.name,
                source: rule.source,
                metric: rule.metric,
                operator: rule.operator,
                severity: rule.severity,
              };
              setRule(
                event.target.value
                  ? { ...baseRule, threshold: Number(event.target.value) }
                  : baseRule,
              );
            }}
            placeholder="Threshold"
          />
          <Button
            disabled={!rule.name || actions.createRule.isPending}
            onClick={() => actions.createRule.mutate(rule, { onSuccess: () => setShowRule(false) })}
          >
            Simpan
          </Button>
        </div>
      )}

      {view === "alerts" ? (
        <>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative max-w-md flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Cari alert" className="pl-9" />
            </div>
            <select value={severity} onChange={(event) => { setSeverity(event.target.value); setPage(1); }} className="h-9 rounded-md border border-input bg-background px-3 text-xs">
              <option value="ALL">Semua severity</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </div>
          {visible.length === 0 ? (
            <EmptyState icon={<BellRing className="h-10 w-10 text-muted-foreground" />} title="Tidak ada alert" description="Tidak ada alert yang sesuai filter pada workspace ini." />
          ) : (
            <div className="grid gap-2">
              {visible.map((alert) => (
                <Card key={alert.id}>
                  <CardContent className="grid gap-3 p-4 lg:grid-cols-[1fr_130px_140px_auto] lg:items-center">
                    <div>
                      <p className="text-sm font-semibold">{alert.title}</p>
                      <p className="text-xs text-muted-foreground">{alert.source} · {alert.message}</p>
                    </div>
                    <Badge variant={severityVariant(alert.severity)} className="w-fit">{alert.severity}</Badge>
                    <Badge variant={alert.status === "RESOLVED" ? "success" : "outline"} className="w-fit">{alert.status}</Badge>
                    <div className="flex gap-2">
                      {alert.status === "ACTIVE" && can("alert.acknowledge") && (
                        <Button size="icon" variant="outline" title="Acknowledge" onClick={() => actions.acknowledge.mutate(alert.id)}>
                          <Check className="h-4 w-4" />
                        </Button>
                      )}
                      {alert.status !== "RESOLVED" && can("alert.resolve") && (
                        <Button size="sm" variant="outline" onClick={() => actions.resolve.mutate(alert.id)}>Resolve</Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
            <span>{page} / {pages}</span>
            <Button size="icon" variant="outline" disabled={page === 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <Button size="icon" variant="outline" disabled={page === pages} onClick={() => setPage((value) => value + 1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </>
      ) : (
        <div className="grid gap-2">
          {(rules.data ?? []).map((item) => (
            <Card key={item.id}>
              <CardContent className="grid gap-3 p-4 md:grid-cols-[1fr_180px_120px_100px] md:items-center">
                <div>
                  <p className="text-sm font-semibold">{item.name}</p>
                  <p className="text-xs text-muted-foreground">{item.source}.{item.metric} {item.operator} {item.threshold ?? "-"}</p>
                </div>
                <p className="text-xs text-muted-foreground">{item.workspaceId ? "Workspace rule" : "Global rule"}</p>
                <Badge variant={severityVariant(item.severity)} className="w-fit">{item.severity}</Badge>
                <Badge variant={item.enabled ? "success" : "outline"} className="w-fit">{item.enabled ? "Enabled" : "Disabled"}</Badge>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
