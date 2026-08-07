"use client";

import type {
  ActorParameter,
  EngineActor,
  EngineHealth,
  EngineJobResult,
  SourcePlatform,
} from "@sios/engine-contracts";
import {
  Boxes,
  Check,
  Copy,
  Cpu,
  Eye,
  KeyRound,
  Play,
  Power,
  RefreshCw,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useInvestigations } from "../../investigation/hooks/useInvestigations";
import { useEngines } from "../hooks/useEngines";
import type { EngineRegistryJob } from "../services/engine.service";
import { visibleEngineIntegrations } from "../utils/visible-engine-platforms";
import { EngineCredentialForm } from "./EngineCredentialForm";
import { EngineResultView } from "./EngineResultView";

type ParameterValues = Record<string, string | boolean>;

const ACTIVE_STATUSES = new Set(["queued", "running", "retrying", "created"]);

function dateInputValue(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultDateWindow() {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - 29);
  return { from: dateInputValue(from), to: dateInputValue(to) };
}

function defaultParameterValue(parameter: ActorParameter): string | boolean {
  if (parameter.type === "boolean") {
    return typeof parameter.defaultValue === "boolean" ? parameter.defaultValue : false;
  }
  return parameter.defaultValue === undefined ? "" : String(parameter.defaultValue);
}

function buildParams(actor: EngineActor, values: ParameterValues): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const parameter of actor.parameters) {
    const raw = values[parameter.name] ?? defaultParameterValue(parameter);
    if (parameter.type === "boolean") {
      params[parameter.name] = Boolean(raw);
      continue;
    }
    const textValue = String(raw).trim();
    if (!textValue && !parameter.required) continue;
    if (parameter.type === "number") {
      params[parameter.name] = Number(textValue);
      continue;
    }
    if (parameter.type === "string-list") {
      params[parameter.name] = textValue
        .split(/\r?\n|,/)
        .map((item) => item.trim())
        .filter(Boolean);
      continue;
    }
    params[parameter.name] = textValue;
  }
  return params;
}

function hasRequiredParameters(actor: EngineActor | undefined, values: ParameterValues): boolean {
  if (!actor) return false;
  return actor.parameters
    .filter((parameter) => parameter.required)
    .every((parameter) => {
      const value = values[parameter.name] ?? defaultParameterValue(parameter);
      return parameter.type === "boolean" || String(value).trim().length > 0;
    });
}

function statusVariant(status: string) {
  if (status === "completed") return "success" as const;
  if (status === "failed" || status === "cancelled") {
    return "destructive" as const;
  }
  if (status === "running") return "info" as const;
  return "warning" as const;
}

function CopyValueButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
  };

  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      className="h-8 w-8 shrink-0"
      onClick={copy}
      aria-label={`Salin ${label}`}
      title={`Salin ${label}`}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-emerald-500" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
    </Button>
  );
}

export function RoleEngineView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const canExecute = can("engine.execute") || can("engine.select");
  const canManageCredentials = can("engine.integration.manage");
  const [selectedPlatform, setSelectedPlatform] = useState<SourcePlatform>("instagram");
  const [actorId, setActorId] = useState("");
  const [parameterValues, setParameterValues] = useState<ParameterValues>({});
  const [showCredentialForm, setShowCredentialForm] = useState(false);
  const [investigationId, setInvestigationId] = useState("");
  const initialDateWindow = defaultDateWindow();
  const [dateFrom, setDateFrom] = useState(initialDateWindow.from);
  const [dateTo, setDateTo] = useState(initialDateWindow.to);

  const {
    enginesQuery,
    actorsQuery,
    jobsQuery,
    credentialsQuery,
    healthMutation,
    crawlMutation,
    cancelMutation,
    resultMutation,
    enableMutation,
    disableMutation,
    runtimeStartMutation,
    runtimeStopMutation,
    credentialMutation,
    revokeCredentialMutation,
  } = useEngines(activeWorkspaceId, selectedPlatform, canManageCredentials);
  const investigationsQuery = useInvestigations(activeWorkspaceId);
  const accessLevel = getAccessLevel("engines");

  if (!activeWorkspaceId || enginesQuery.isLoading) {
    return <LoadingState />;
  }
  if (enginesQuery.isError) {
    return (
      <ErrorAlert
        title="Engine registry tidak tersedia"
        message={enginesQuery.error.message}
        onRetry={() => enginesQuery.refetch()}
      />
    );
  }

  const engines = visibleEngineIntegrations(enginesQuery.data ?? []);
  if (engines.length === 0) {
    return (
      <EmptyState
        icon={<Boxes className="h-10 w-10 text-muted-foreground" />}
        title="Belum ada engine terdaftar"
        description="Registry akan tampil setelah engine tersedia untuk workspace."
      />
    );
  }

  const actors = actorsQuery.data ?? [];
  const selectedActor = actors.find((actor) => actor.actorId === actorId) ?? actors[0];
  const selectedActorId = selectedActor?.actorId ?? "";
  const requiresDateRange =
    ((selectedPlatform === "instagram" || selectedPlatform === "tiktok") &&
      (selectedActorId === "keyword_search" || selectedActorId === "hashtag_search")) ||
    (selectedPlatform === "twitter" && selectedActorId === "twitter_search_tweets");
  const validDateRange =
    !requiresDateRange ||
    Boolean(dateFrom && dateTo && dateFrom <= dateTo && dateTo <= dateInputValue(new Date()));
  const selectedEngine = engines.find((engine) => engine.platform === selectedPlatform);
  const availableInvestigations = (investigationsQuery.data?.items ?? []).filter(
    (item) => item.status !== "completed" && item.status !== "cancelled",
  );
  const selectedInvestigationId = investigationId || availableInvestigations[0]?.id || "";
  const jobs = jobsQuery.data ?? [];
  const credentials = credentialsQuery.data ?? [];
  const canSubmitCrawl = Boolean(
    selectedEngine?.enabled &&
    selectedInvestigationId &&
    hasRequiredParameters(selectedActor, parameterValues) &&
    validDateRange,
  );
  const canReadResults = can("engine.result.read");

  const selectPlatform = (platform: SourcePlatform) => {
    setSelectedPlatform(platform);
    setActorId("");
    setParameterValues({});
    setShowCredentialForm(false);
    credentialMutation.reset();
    resultMutation.reset();
  };

  const selectActor = (nextActorId: string) => {
    setActorId(nextActorId);
    setParameterValues({});
  };

  const setParameter = (parameter: ActorParameter, value: string | boolean) => {
    setParameterValues((current) => ({
      ...current,
      [parameter.name]: value,
    }));
  };

  const handleCrawl = () => {
    if (!selectedActor) return;
    const params = buildParams(selectedActor, parameterValues);
    if (requiresDateRange) {
      const from = new Date(`${dateFrom}T00:00:00.000Z`);
      const to = new Date(`${dateTo}T00:00:00.000Z`);
      const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
      const untilExclusive = new Date(to);
      untilExclusive.setUTCDate(untilExclusive.getUTCDate() + 1);
      const dateParams: Record<string, unknown> = {
        date_from: dateFrom,
        date_to: dateTo,
        days,
        lookback_days: days,
      };
      if (selectedPlatform === "twitter") {
        dateParams.since = dateFrom;
        dateParams.until = dateInputValue(untilExclusive);
      }
      Object.assign(params, dateParams);
    }
    crawlMutation.mutate({
      platform: selectedPlatform,
      request: {
        investigationId: selectedInvestigationId,
        actor: selectedActor.actorId,
        mode: selectedActor.recommendedMode,
        params,
        priority: 4,
      },
    });
  };

  const latestError =
    actorsQuery.error?.message ||
    jobsQuery.error?.message ||
    credentialsQuery.error?.message ||
    healthMutation.error?.message ||
    crawlMutation.error?.message ||
    cancelMutation.error?.message ||
    resultMutation.error?.message ||
    enableMutation.error?.message ||
    disableMutation.error?.message ||
    runtimeStartMutation.error?.message ||
    runtimeStopMutation.error?.message ||
    credentialMutation.error?.message ||
    revokeCredentialMutation.error?.message;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <Cpu className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Engine Registry & Actor Runtime</h2>
            <p className="text-xs text-muted-foreground">
              Access level: {accessLevel} -{" "}
              {jobs.filter((job) => ACTIVE_STATUSES.has(job.status)).length} active jobs
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canExecute ? (
            <select
              aria-label="Investigation untuk engine job"
              value={selectedInvestigationId}
              onChange={(event) => setInvestigationId(event.target.value)}
              className="h-8 min-w-48 rounded-md border border-input bg-background px-3 text-xs"
            >
              <option value="">Pilih investigation</option>
              {availableInvestigations.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          ) : null}
          {canManageCredentials ? (
            <Button
              size="sm"
              className="gap-2"
              onClick={() => setShowCredentialForm((visible) => !visible)}
            >
              <KeyRound className="h-3.5 w-3.5" />
              API Key
            </Button>
          ) : null}
        </div>
      </div>

      {latestError ? <ErrorAlert title="Aksi engine gagal" message={latestError} /> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Platform</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-6">
            {engines.map((engine) => (
              <button
                key={engine.platform}
                type="button"
                onClick={() => selectPlatform(engine.platform)}
                className={`min-h-20 rounded-md border p-3 text-left transition-colors ${
                  selectedPlatform === engine.platform
                    ? "border-primary bg-primary/10"
                    : "border-border bg-accent/20 hover:bg-accent/40"
                }`}
              >
                <span className="block text-xs font-semibold text-foreground">
                  {engine.displayName}
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {engine.actorCount ?? 0} actors
                </span>
                <Badge
                  className="mt-2"
                  variant={
                    !engine.enabled
                      ? "outline"
                      : engine.runtimeStatus === "running"
                        ? "success"
                        : "info"
                  }
                >
                  {!engine.enabled
                    ? "disabled"
                    : engine.runtimeStatus === "running"
                      ? "running"
                      : "sleeping"}
                </Badge>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {showCredentialForm && selectedActor ? (
        <EngineCredentialForm
          key={selectedPlatform}
          platform={selectedPlatform}
          actors={actors}
          isSubmitting={credentialMutation.isPending}
          onCancel={() => setShowCredentialForm(false)}
          onSubmit={(values) =>
            credentialMutation.mutate({
              ...values,
              platform: selectedPlatform,
            })
          }
        />
      ) : null}

      {credentialMutation.data ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">API key berhasil dibuat</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-xs md:grid-cols-2">
            <div>
              <Label>Client ID</Label>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted p-3">
                  {credentialMutation.data.clientId}
                </code>
                <CopyValueButton value={credentialMutation.data.clientId} label="Client ID" />
              </div>
            </div>
            <div>
              <Label>API Key - hanya ditampilkan sekali</Label>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-muted p-3">
                  {credentialMutation.data.secret}
                </code>
                <CopyValueButton value={credentialMutation.data.secret} label="API Key" />
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">
            Actor Catalog - {selectedEngine?.displayName ?? selectedPlatform}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {actorsQuery.isLoading ? (
            <LoadingState />
          ) : actors.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Tidak ada actor terdaftar untuk platform ini.
            </p>
          ) : (
            <>
              <div className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                {actors.map((actor) => (
                  <div
                    key={actor.actorId}
                    className={`relative min-h-24 rounded-md border ${
                      selectedActorId === actor.actorId
                        ? "border-primary bg-primary/10"
                        : "border-border bg-accent/20 hover:bg-accent/40"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => selectActor(actor.actorId)}
                      className="min-h-24 w-full p-3 pr-12 text-left"
                    >
                      <span className="block text-xs font-semibold">{actor.name}</span>
                      <span className="mt-1 block font-mono text-[11px] text-primary">
                        {actor.actorId}
                      </span>
                      <span className="mt-1 line-clamp-2 block text-[11px] text-muted-foreground">
                        {actor.description}
                      </span>
                    </button>
                    <div className="absolute right-2 top-2">
                      <CopyValueButton value={actor.actorId} label={`Actor ID ${actor.name}`} />
                    </div>
                  </div>
                ))}
              </div>

              {selectedActor && canExecute ? (
                <div className="border-t border-border pt-5">
                  <div className="mb-4 flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold">Jalankan {selectedActor.name}</h3>
                    <Badge variant="info">{selectedActor.actorId}</Badge>
                    <CopyValueButton value={selectedActor.actorId} label="Actor ID" />
                    <Badge variant="outline">{selectedActor.recommendedMode}</Badge>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {selectedActor.parameters.map((parameter) => (
                      <ActorParameterInput
                        key={parameter.name}
                        parameter={parameter}
                        value={parameterValues[parameter.name] ?? defaultParameterValue(parameter)}
                        onChange={(value) => setParameter(parameter, value)}
                      />
                    ))}
                  </div>
                  {requiresDateRange ? (
                    <div className="mt-4 rounded-md border border-border bg-muted/30 p-4">
                      <Label className="text-xs font-bold uppercase">Periode hasil scraping</Label>
                      <div className="mt-2 grid gap-3 md:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="engine-date-from" className="text-xs">
                            Tanggal mulai
                          </Label>
                          <Input
                            id="engine-date-from"
                            type="date"
                            value={dateFrom}
                            max={dateTo || dateInputValue(new Date())}
                            onChange={(event) => setDateFrom(event.target.value)}
                            required
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="engine-date-to" className="text-xs">
                            Tanggal selesai
                          </Label>
                          <Input
                            id="engine-date-to"
                            type="date"
                            value={dateTo}
                            min={dateFrom}
                            max={dateInputValue(new Date())}
                            onChange={(event) => setDateTo(event.target.value)}
                            required
                          />
                        </div>
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">
                        Engine hanya menyimpan postingan bertanggal {dateFrom}–{dateTo}. Data tanpa
                        tanggal atau di luar periode akan dibuang.
                      </p>
                    </div>
                  ) : null}
                  <div className="mt-5 flex justify-end">
                    <Button
                      className="gap-2"
                      onClick={handleCrawl}
                      disabled={crawlMutation.isPending || !canSubmitCrawl}
                    >
                      <Play className="h-4 w-4" />
                      {crawlMutation.isPending ? "Mengantrekan..." : "Jalankan Actor"}
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Engine Control</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {engines.map((engine) => (
            <div
              key={engine.platform}
              className="grid gap-3 rounded-md border border-border p-3 text-xs lg:grid-cols-[1fr_auto]"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{engine.displayName}</span>
                  <Badge variant={engine.enabled ? "success" : "outline"}>
                    {engine.enabled ? "auto-start enabled" : "disabled"}
                  </Badge>
                  <Badge variant={engine.runtimeStatus === "running" ? "success" : "info"}>
                    {engine.runtimeStatus ?? "unavailable"}
                  </Badge>
                  <Badge variant={engine.configured ? "info" : "warning"}>
                    {engine.integrationStatus}
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground">
                  {engine.platform} - {engine.actorCount ?? 0} actors - {engine.jobs ?? 0} jobs
                  {engine.idleTimeoutSeconds
                    ? ` - tidur otomatis setelah ${engine.idleTimeoutSeconds} detik idle`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {can("engine.health.view") && engine.capabilities.health ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    onClick={() => healthMutation.mutate(engine.platform)}
                    disabled={healthMutation.isPending}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Health
                  </Button>
                ) : null}
                {can("engine.enable") && !engine.enabled ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    title={
                      engine.configured ? "Enable engine" : "Engine upstream belum dikonfigurasi"
                    }
                    onClick={() => enableMutation.mutate(engine.platform)}
                    disabled={enableMutation.isPending || !engine.configured}
                  >
                    <Power className="h-3.5 w-3.5" />
                    {engine.configured ? "Aktifkan" : "Setup required"}
                  </Button>
                ) : null}
                {can("engine.enable") && engine.enabled && engine.runtimeStatus !== "running" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    onClick={() => runtimeStartMutation.mutate(engine.platform)}
                    disabled={runtimeStartMutation.isPending}
                  >
                    <Power className="h-3.5 w-3.5" />
                    Start
                  </Button>
                ) : null}
                {can("engine.disable") && engine.enabled && engine.runtimeStatus === "running" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    onClick={() => runtimeStopMutation.mutate(engine.platform)}
                    disabled={runtimeStopMutation.isPending}
                    title="Tidurkan container; auto-start tetap aktif untuk scraping berikutnya"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Sleep
                  </Button>
                ) : null}
                {can("engine.disable") && engine.enabled ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    onClick={() => disableMutation.mutate(engine.platform)}
                    disabled={disableMutation.isPending}
                  >
                    <Power className="h-3.5 w-3.5" />
                    Nonaktifkan auto-start
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
          {healthMutation.data ? (
            <div className="rounded-md border border-border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold capitalize">{healthMutation.data.platform}</span>
                <Badge variant={healthVariant(healthMutation.data.status)}>
                  {healthMutation.data.status}
                </Badge>
                <span className="text-muted-foreground">
                  {new Date(healthMutation.data.checkedAt).toLocaleString("id-ID")}
                </span>
              </div>
              <p className="mt-2 text-muted-foreground">{healthMessage(healthMutation.data)}</p>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <EngineJobs
        jobs={jobs}
        canCancel={canExecute}
        canReadResults={canReadResults}
        cancelling={cancelMutation.isPending}
        loadingResult={resultMutation.isPending}
        result={resultMutation.data}
        onCancel={(job) =>
          cancelMutation.mutate({
            platform: job.platform,
            jobId: job.jobId,
          })
        }
        onViewResult={(job) =>
          resultMutation.mutate({
            platform: job.platform,
            jobId: job.jobId,
          })
        }
      />

      {canManageCredentials ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Integration API Keys</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {credentials.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Belum ada API key untuk workspace ini.
              </p>
            ) : (
              credentials.map((credential) => (
                <div
                  key={credential.id}
                  className="grid gap-2 rounded-md border border-border p-3 text-xs md:grid-cols-[1fr_auto]"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{credential.name}</span>
                      <Badge variant={credential.active ? "success" : "outline"}>
                        {credential.active ? "active" : "revoked"}
                      </Badge>
                      <Badge variant="info">{credential.engine?.platform ?? "unknown"}</Badge>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <p className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
                        {credential.clientId}
                      </p>
                      <CopyValueButton
                        value={credential.clientId}
                        label={`Client ID ${credential.name}`}
                      />
                    </div>
                    <p className="mt-1 text-muted-foreground">
                      {
                        credential.scope.filter((scope) => scope.startsWith("actor.execute:"))
                          .length
                      }{" "}
                      actor scopes
                    </p>
                  </div>
                  {credential.active && can("engine.credential.revoke") ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      className="gap-1"
                      onClick={() => revokeCredentialMutation.mutate(credential.id)}
                      disabled={revokeCredentialMutation.isPending}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </Button>
                  ) : null}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function ActorParameterInput({
  parameter,
  value,
  onChange,
}: {
  parameter: ActorParameter;
  value: string | boolean;
  onChange: (value: string | boolean) => void;
}) {
  if (parameter.type === "boolean") {
    return (
      <label className="flex min-h-10 items-center gap-2 rounded-md border border-input px-3 text-sm">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(event.target.checked)}
          className="h-4 w-4 accent-primary"
        />
        {parameter.label}
      </label>
    );
  }

  if (parameter.type === "select") {
    return (
      <div className="space-y-2">
        <Label htmlFor={`actor-param-${parameter.name}`}>{parameter.label}</Label>
        <select
          id={`actor-param-${parameter.name}`}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          {parameter.options?.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (parameter.type === "string-list") {
    return (
      <div className="space-y-2 md:col-span-2">
        <Label htmlFor={`actor-param-${parameter.name}`}>{parameter.label}</Label>
        <textarea
          id={`actor-param-${parameter.name}`}
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          placeholder={parameter.placeholder}
          rows={4}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={`actor-param-${parameter.name}`}>{parameter.label}</Label>
      <Input
        id={`actor-param-${parameter.name}`}
        type={parameter.type === "number" ? "number" : parameter.type === "url" ? "url" : "text"}
        required={parameter.required}
        min={parameter.min}
        max={parameter.max}
        value={String(value)}
        placeholder={parameter.placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function EngineJobs({
  jobs,
  canCancel,
  canReadResults,
  cancelling,
  loadingResult,
  result,
  onCancel,
  onViewResult,
}: {
  jobs: EngineRegistryJob[];
  canCancel: boolean;
  canReadResults: boolean;
  cancelling: boolean;
  loadingResult: boolean;
  result: EngineJobResult | undefined;
  onCancel: (job: EngineRegistryJob) => void;
  onViewResult: (job: EngineRegistryJob) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Persistent Job Monitor</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Belum ada job. Job baru akan tersimpan dan tetap tampil setelah refresh.
          </p>
        ) : (
          jobs.slice(0, 30).map((job) => (
            <div
              key={job.registryJobId}
              className="grid gap-3 rounded-md border border-border p-3 text-xs lg:grid-cols-[1fr_auto]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold capitalize">{job.platform}</span>
                  <Badge variant={statusVariant(job.status)}>{job.status}</Badge>
                  <span className="font-mono text-[11px] text-primary">{job.actor ?? "actor"}</span>
                </div>
                <p className="mt-1 truncate text-muted-foreground">
                  {job.target} - {job.records} records
                </p>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">{job.jobId}</p>
                {job.errorMessage ? (
                  <p className="mt-1 text-destructive">{job.errorMessage}</p>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                {canReadResults && job.status === "completed" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1"
                    onClick={() => onViewResult(job)}
                    disabled={loadingResult}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {loadingResult ? "Memuat..." : "Lihat hasil"}
                  </Button>
                ) : null}
                {canCancel && ACTIVE_STATUSES.has(job.status) ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    className="gap-1"
                    onClick={() => onCancel(job)}
                    disabled={cancelling}
                  >
                    <Square className="h-3.5 w-3.5" />
                    Cancel
                  </Button>
                ) : null}
              </div>
            </div>
          ))
        )}
        {result ? (
          <section className="mt-4 border-t border-border pt-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold">Hasil scraping</h3>
              <Badge variant="success">{result.status}</Badge>
              <Badge variant="info">{result.platform}</Badge>
              <span className="font-mono text-[11px] text-muted-foreground">{result.jobId}</span>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">
              {result.records} records - diambil{" "}
              {new Date(result.retrievedAt).toLocaleString("id-ID")}
            </p>
            <EngineResultView result={result} />
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}

function healthVariant(status: EngineHealth["status"]): "success" | "warning" | "destructive" {
  if (status === "healthy") return "success";
  if (status === "degraded") return "warning";
  return "destructive";
}

function healthMessage(health: EngineHealth): string {
  const details = health.details ?? {};
  const data =
    typeof details.data === "object" && details.data !== null
      ? (details.data as Record<string, unknown>)
      : {};
  const scraper =
    typeof details.scraper === "object" && details.scraper !== null
      ? (details.scraper as Record<string, unknown>)
      : {};
  const sessionInfo =
    typeof data.session_info === "object" && data.session_info !== null
      ? (data.session_info as Record<string, unknown>)
      : {};
  const message =
    details.error ??
    sessionInfo.error ??
    scraper.message ??
    details.message ??
    details.integrationStatus;
  return typeof message === "string"
    ? message
    : health.status === "healthy"
      ? "Engine siap menerima crawl."
      : "Engine belum siap. Periksa konfigurasi upstream.";
}
