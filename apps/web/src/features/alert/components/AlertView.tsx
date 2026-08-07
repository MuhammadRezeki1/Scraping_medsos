"use client";

import { BellRing, Check, ChevronLeft, ChevronRight, Search } from "lucide-react";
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

const PAGE_SIZE = 10;

function severityVariant(severity: string) {
  if (severity === "CRITICAL" || severity === "HIGH") return "destructive";
  if (severity === "MEDIUM") return "warning";
  return "info";
}

export function AlertView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can } = usePermission();
  const { alerts } = useAlerts(activeWorkspaceId);
  const actions = useAlertActions(activeWorkspaceId ?? "");
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("ALL");
  const [page, setPage] = useState(1);

  const filtered = useMemo(
    () =>
      (alerts.data ?? []).filter(
        (alert) =>
          (severity === "ALL" || alert.severity === severity) &&
          `${alert.title} ${alert.source} ${alert.message}`
            .toLocaleLowerCase()
            .includes(search.toLocaleLowerCase()),
      ),
    [alerts.data, search, severity],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (!activeWorkspaceId || alerts.isLoading) return <LoadingState />;
  if (alerts.isError) {
    return (
      <ErrorAlert
        title="Realtime Alerts tidak dapat dimuat"
        message={alerts.error.message}
        onRetry={() => alerts.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Cari notifikasi session, cookie, rate limit, atau worker"
            className="pl-9"
          />
        </div>
        <select
          value={severity}
          onChange={(event) => {
            setSeverity(event.target.value);
            setPage(1);
          }}
          className="h-9 rounded-md border border-input bg-background px-3 text-xs"
        >
          <option value="ALL">Semua severity</option>
          <option value="CRITICAL">Critical</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<BellRing className="h-10 w-10 text-muted-foreground" />}
          title="Tidak ada alert aktif"
          description="Cookie/session, rate limit, dan worker saat ini tidak melaporkan gangguan."
        />
      ) : (
        <div className="grid gap-2">
          {visible.map((alert) => (
            <Card key={alert.id}>
              <CardContent className="grid gap-3 p-4 lg:grid-cols-[1fr_130px_140px_auto] lg:items-center">
                <div>
                  <p className="text-sm font-semibold">{alert.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {alert.source} · {alert.message}
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                    {new Date(alert.createdAt).toLocaleString("id-ID", {
                      timeZone: "Asia/Jakarta",
                    })} WIB
                  </p>
                </div>
                <Badge variant={severityVariant(alert.severity)} className="w-fit">
                  {alert.severity}
                </Badge>
                <Badge
                  variant={alert.status === "RESOLVED" ? "success" : "outline"}
                  className="w-fit"
                >
                  {alert.status}
                </Badge>
                <div className="flex gap-2">
                  {alert.status === "ACTIVE" && can("alert.acknowledge") && (
                    <Button
                      size="icon"
                      variant="outline"
                      title="Tandai sudah dilihat"
                      onClick={() => actions.acknowledge.mutate(alert.id)}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                  )}
                  {alert.status !== "RESOLVED" && can("alert.resolve") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => actions.resolve.mutate(alert.id)}
                    >
                      Selesaikan
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
        <span>
          {page} / {pages}
        </span>
        <Button
          size="icon"
          variant="outline"
          disabled={page === 1}
          onClick={() => setPage((value) => value - 1)}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="outline"
          disabled={page === pages}
          onClick={() => setPage((value) => value + 1)}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
