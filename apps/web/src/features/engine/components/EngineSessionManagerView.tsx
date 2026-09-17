"use client";

import type {
  EngineSessionUpdateRequest,
  EngineSessionEntry,
  EngineSessionKind,
  EngineSessionStatus,
  SourcePlatform,
} from "@sios/engine-contracts";
import { ENGINE_SESSION_SLOT_LIMIT } from "@sios/engine-contracts";
import { Check, Copy, Cookie, Database, FileJson, RefreshCw, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "../../../components/common/EmptyState";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import { LoadingState } from "../../../components/common/LoadingState";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useWorkspaceStore } from "../../../stores/workspace.store";
import { usePermission } from "../../auth/hooks/usePermission";
import { useEngineSessions } from "../hooks/useEngineSessions";
import {
  friendlySessionError,
  requiredPlatformCookies,
  validatePlatformCookies,
} from "../utils/session-cookie-validation";
import { resolveSavedSessionId, sessionUsageLabel } from "../utils/session-label-target";
import { visibleEngineIntegrations } from "../utils/visible-engine-platforms";

const DEFAULT_PLATFORM: SourcePlatform = "instagram";
const MAX_SESSION_FILE_BYTES = 3 * 1024 * 1024;
const MAX_SESSION_JSON_CHARACTERS = 1_000_000;
const SESSION_LABELS_STORAGE_PREFIX = "sios.engine-session-labels";

type SessionDialog =
  | { kind: "confirm-save"; request: EngineSessionUpdateRequest; label?: string }
  | { kind: "confirm-clear"; sessionId?: string; label?: string }
  | { kind: "session-warning"; title: string; description: string }
  | { kind: "error"; title: string; description: string }
  | { kind: "success"; title: string; description: string };

function statusVariant(
  status: EngineSessionStatus["status"] | EngineSessionEntry["status"],
): "success" | "warning" | "destructive" | "outline" {
  if (status === "ready" || status === "configured" || status === "not-required") return "success";
  if (status === "unsupported") return "outline";
  if (status === "invalid") return "destructive";
  return "warning";
}

function kindIcon(kind: EngineSessionKind) {
  if (kind === "account-db") return <Database className="h-4 w-4" />;
  if (kind === "session-json") return <FileJson className="h-4 w-4" />;
  return <Cookie className="h-4 w-4" />;
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Session JSON belum diisi.");
  return JSON.parse(trimmed) as unknown;
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return window.btoa(binary);
}

export function EngineSessionManagerView() {
  const { activeWorkspaceId } = useWorkspaceStore();
  const { can, getAccessLevel } = usePermission();
  const canManageSessions = can("engine.integration.manage");
  const [selectedPlatform, setSelectedPlatform] = useState<SourcePlatform>(DEFAULT_PLATFORM);
  const [sessionText, setSessionText] = useState("");
  const [sessionLabel, setSessionLabel] = useState("");
  const [twitterFileName, setTwitterFileName] = useState("");
  const [twitterDbBase64, setTwitterDbBase64] = useState("");
  const [localError, setLocalError] = useState("");
  const [dialog, setDialog] = useState<SessionDialog | null>(null);
  const warnedSessions = useRef(new Set<string>());
  const sessionLabelsStorageKey = activeWorkspaceId
    ? `${SESSION_LABELS_STORAGE_PREFIX}:${activeWorkspaceId}:${selectedPlatform}`
    : "";
  const [sessionLabelsByKey, setSessionLabelsByKey] = useState<
    Record<string, Record<string, string>>
  >({});
  const sessionLabels = useMemo(
    () =>
      sessionLabelsStorageKey
        ? (sessionLabelsByKey[sessionLabelsStorageKey] ??
          readSessionLabels(sessionLabelsStorageKey))
        : {},
    [sessionLabelsByKey, sessionLabelsStorageKey],
  );
  const setSessionLabels = (
    update: Record<string, string> | ((current: Record<string, string>) => Record<string, string>),
  ) => {
    if (!sessionLabelsStorageKey) return;
    setSessionLabelsByKey((currentByKey) => {
      const current =
        currentByKey[sessionLabelsStorageKey] ?? readSessionLabels(sessionLabelsStorageKey);
      const next = typeof update === "function" ? update(current) : update;
      return { ...currentByKey, [sessionLabelsStorageKey]: next };
    });
  };
  const [copiedActorId, setCopiedActorId] = useState("");
  const { enginesQuery, actorsQuery, sessionQuery, updateSession, clearSession } =
    useEngineSessions(activeWorkspaceId, selectedPlatform);
  const accessLevel = getAccessLevel("engine-sessions");
  const engines = useMemo(
    () => visibleEngineIntegrations(enginesQuery.data ?? []),
    [enginesQuery.data],
  );

  const selectedEngine = useMemo(
    () => engines.find((engine) => engine.platform === selectedPlatform),
    [engines, selectedPlatform],
  );
  const session = sessionQuery.data;
  const sessionDetails = useMemo(() => displaySessionDetails(session ?? {}), [session]);
  const sessionSlots = session?.sessions ?? [];
  const sessionSlotLimit = session?.slotLimit ?? ENGINE_SESSION_SLOT_LIMIT;
  const emptySessionSlots = Array.from({
    length: Math.max(0, sessionSlotLimit - sessionSlots.length),
  });
  const sessionCapacityReached = sessionSlots.length >= sessionSlotLimit;
  useEffect(() => {
    if (!session) return;
    if (
      session.status !== "invalid" &&
      session.status !== "missing" &&
      session.status !== "degraded"
    ) {
      // A later invalid cycle should be allowed to notify again after the
      // platform has genuinely recovered.
      for (const key of warnedSessions.current) {
        if (key.startsWith(`${selectedPlatform}:`)) warnedSessions.current.delete(key);
      }
      return;
    }
    const unhealthySessionIds = (session.sessions ?? [])
      .filter(
        (entry) =>
          entry.status === "invalid" ||
          entry.status === "cooldown" ||
          entry.verificationStatus === "failed",
      )
      .map((entry) => entry.id)
      .sort()
      .join(",");
    const warningKey = `${selectedPlatform}:${session.status}:${unhealthySessionIds}`;
    if (warnedSessions.current.has(warningKey)) return;
    warnedSessions.current.add(warningKey);
    setDialog({
      kind: "session-warning",
      title: `Session ${selectedEngine?.displayName ?? selectedPlatform} perlu diperbarui`,
      description:
        session.message ||
        "Session tidak valid atau belum tersedia. Perbarui session sebelum menjalankan scraping yang memerlukan login.",
    });
  }, [selectedEngine?.displayName, selectedPlatform, session]);
  const latestError =
    localError ||
    (enginesQuery.error
      ? friendlySessionError(enginesQuery.error, "engine", "load")
      : actorsQuery.error
        ? friendlySessionError(
            actorsQuery.error,
            selectedEngine?.displayName ?? selectedPlatform,
            "load",
          )
        : sessionQuery.error
          ? friendlySessionError(
              sessionQuery.error,
              selectedEngine?.displayName ?? selectedPlatform,
              "load",
            )
          : "");

  if (!activeWorkspaceId || enginesQuery.isLoading) return <LoadingState />;
  if (!canManageSessions) {
    return (
      <EmptyState
        icon={<Cookie className="h-10 w-10 text-muted-foreground" />}
        title="Akses session tidak tersedia"
        description="Session engine dikelola oleh role yang memiliki engine.integration.manage."
      />
    );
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

  const kind = session?.kind ?? "cookies";
  const sessionManageable = session?.supported !== false;
  const canSubmit =
    sessionManageable &&
    session?.required !== false &&
    !sessionCapacityReached &&
    (kind === "account-db" ? Boolean(twitterDbBase64) : Boolean(sessionText.trim()));

  const resetInput = () => {
    setSessionText("");
    setSessionLabel("");
    setTwitterFileName("");
    setTwitterDbBase64("");
    setLocalError("");
    setCopiedActorId("");
  };

  const selectPlatform = (platform: SourcePlatform) => {
    setSelectedPlatform(platform);
    resetInput();
    updateSession.reset();
    clearSession.reset();
  };

  const requestSave = () => {
    setLocalError("");
    try {
      if (sessionCapacityReached) {
        throw new Error(
          `Semua ${sessionSlotLimit} slot sudah terisi. Hapus satu slot sebelum menambahkan session baru.`,
        );
      }
      if (sessionText.length > MAX_SESSION_JSON_CHARACTERS) {
        throw new Error("Session JSON terlalu besar. Batas maksimum adalah 1 MB teks.");
      }
      const label = normalizeSessionLabel(sessionLabel);
      if (label.length > 120) {
        throw new Error("Label session maksimal 120 karakter.");
      }
      const payload =
        kind === "account-db"
          ? { accountDbBase64: twitterDbBase64, filename: twitterFileName }
          : normalizeSessionPayload(kind, parseJson(sessionText));
      if (kind === "cookies") validatePlatformCookies(selectedPlatform, payload);
      setDialog({
        kind: "confirm-save",
        request: { kind, payload },
        ...(label ? { label } : {}),
      });
    } catch (error) {
      setDialog({
        kind: "error",
        title: `Cookie ${selectedEngine?.displayName ?? selectedPlatform} belum tersimpan`,
        description: friendlySessionError(error, selectedEngine?.displayName ?? selectedPlatform),
      });
    }
  };

  const confirmDialog = () => {
    if (!dialog) return;
    if (dialog.kind === "success" || dialog.kind === "session-warning" || dialog.kind === "error") {
      setDialog(null);
      return;
    }

    if (dialog.kind === "confirm-save") {
      const savedLabel = dialog.label;
      const sessionsBeforeSave = sessionSlots;
      updateSession.mutate(dialog.request, {
        onSuccess: (status) => {
          const savedSessionId = resolveSavedSessionId(sessionsBeforeSave, status);
          if (savedLabel && savedSessionId && sessionLabelsStorageKey) {
            setSessionLabels((current) => {
              const next = { ...current, [savedSessionId]: savedLabel };
              persistSessionLabels(sessionLabelsStorageKey, next);
              return next;
            });
          }
          resetInput();
          const healthyCount = status.healthySessionCount ?? 0;
          const totalCount = status.totalSessionCount ?? status.sessions?.length ?? 0;
          const allVerified = status.status === "ready" && healthyCount === totalCount;
          setDialog(
            allVerified
              ? {
                  kind: "success",
                  title: `Session ${selectedEngine?.displayName ?? selectedPlatform} aman`,
                  description: `Session berhasil disimpan. ${healthyCount}/${totalCount} sesi lolos verifikasi.`,
                }
              : {
                  kind: "session-warning",
                  title: `Session ${selectedEngine?.displayName ?? selectedPlatform} perlu diperbarui`,
                  description:
                    status.message ||
                    `Session berhasil disimpan, tetapi baru ${healthyCount}/${totalCount} sesi yang lolos verifikasi.`,
                },
          );
        },
        onError: (error) =>
          setDialog({
            kind: "error",
            title: `Cookie ${selectedEngine?.displayName ?? selectedPlatform} belum tersimpan`,
            description: friendlySessionError(
              error,
              selectedEngine?.displayName ?? selectedPlatform,
            ),
          }),
      });
      return;
    }

    clearSession.mutate(dialog.sessionId ? { sessionId: dialog.sessionId } : {}, {
      onSuccess: () => {
        if (dialog.sessionId && sessionLabelsStorageKey) {
          setSessionLabels((current) => {
            const next = { ...current };
            delete next[dialog.sessionId as string];
            persistSessionLabels(sessionLabelsStorageKey, next);
            return next;
          });
        }
        resetInput();
        setDialog({
          kind: "success",
          title: "Session berhasil dihapus",
          description: dialog.sessionId
            ? `Slot ${dialog.label ?? "session"} sudah dihapus. Engine otomatis memakai slot valid berikutnya.`
            : `Semua cookie session ${selectedEngine?.displayName ?? selectedPlatform} sudah dihapus.`,
        });
      },
      onError: (error) =>
        setDialog({
          kind: "error",
          title: `Session ${selectedEngine?.displayName ?? selectedPlatform} belum terhapus`,
          description: friendlySessionError(
            error,
            selectedEngine?.displayName ?? selectedPlatform,
            "clear",
          ),
        }),
    });
  };

  const copyActorId = async (actorId: string) => {
    try {
      await navigator.clipboard.writeText(actorId);
      setCopiedActorId(actorId);
    } catch {
      setLocalError("Actor ID tidak dapat disalin oleh browser.");
    }
  };

  const onTwitterFile = async (file: File | undefined) => {
    setLocalError("");
    if (!file) return;
    if (file.size > MAX_SESSION_FILE_BYTES) {
      setTwitterFileName("");
      setTwitterDbBase64("");
      setLocalError("File session terlalu besar. Batas maksimum adalah 3 MB.");
      return;
    }
    setTwitterFileName(file.name);
    try {
      setTwitterDbBase64(await fileToBase64(file));
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "File tidak dapat dibaca.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <Cookie className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Engine Session Manager</h2>
            <p className="text-xs text-muted-foreground">Access level: {accessLevel}</p>
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="gap-2"
          onClick={() => sessionQuery.refetch()}
          disabled={sessionQuery.isFetching}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {latestError ? <ErrorAlert title="Session engine gagal" message={latestError} /> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Platform Session</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-6">
            {engines.map((engine) => (
              <button
                key={engine.platform}
                type="button"
                onClick={() => selectPlatform(engine.platform)}
                className={`min-h-24 rounded-md border p-3 text-left transition-colors ${
                  selectedPlatform === engine.platform
                    ? "border-primary bg-primary/10"
                    : "border-border bg-accent/20 hover:bg-accent/40"
                }`}
              >
                <span className="block text-xs font-semibold text-foreground">
                  {engine.displayName}
                </span>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {engine.integrationStatus}
                </span>
                <Badge className="mt-2" variant={engine.enabled ? "success" : "outline"}>
                  {engine.enabled ? "enabled" : "disabled"}
                </Badge>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              {kindIcon(kind)}
              {selectedEngine?.displayName ?? selectedPlatform}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {sessionQuery.isLoading ? <LoadingState /> : null}
            {session ? (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-xs">
                <Badge variant={statusVariant(session.status)}>{session.status}</Badge>
                <Badge variant="info">{session.kind}</Badge>
                <span className="text-muted-foreground">{session.message}</span>
              </div>
            ) : null}

            {session && session.required !== false && session.supported !== false ? (
              <div className="rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-foreground">Slot session</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Hanya slot yang lolos verifikasi langsung yang dinyatakan aman. Slot cooldown
                      akan dicoba kembali otomatis; hanya slot invalid yang perlu diperbarui.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Badge variant="info">
                      {session.healthySessionCount ?? 0}/
                      {session.totalSessionCount ?? sessionSlots.length} siap
                    </Badge>
                    {typeof session.searchHealthySessionCount === "number" ? (
                      <Badge
                        variant={session.searchHealthySessionCount > 0 ? "outline" : "warning"}
                      >
                        {session.searchHealthySessionCount}/
                        {session.totalSessionCount ?? sessionSlots.length} siap pencarian
                      </Badge>
                    ) : null}
                    <Badge variant={sessionCapacityReached ? "warning" : "outline"}>
                      {sessionSlots.length}/{sessionSlotLimit} slot terisi
                    </Badge>
                  </div>
                </div>
                <div className="mt-3 space-y-2">
                  {sessionSlots.map((entry) => {
                    const usageLabel = sessionUsageLabel(entry, session.activeSessionId);
                    return (
                      <div
                        key={entry.id}
                        className="flex min-w-0 items-center justify-between gap-3 rounded-md bg-accent/30 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {sessionLabels[entry.id] ?? entry.label ?? entry.username}
                            </span>
                            <Badge variant={statusVariant(entry.status)}>{entry.status}</Badge>
                            {entry.verificationStatus === "verified" ? (
                              <Badge variant="info">{usageLabel}</Badge>
                            ) : (
                              <Badge variant="warning">
                                {entry.verificationStatus === "failed"
                                  ? "verifikasi gagal"
                                  : "belum diverifikasi"}
                              </Badge>
                            )}
                            {usageLabel === "aktif utama" ? (
                              <Badge variant="outline">default</Badge>
                            ) : null}
                            {entry.searchStatus && entry.searchStatus !== "ready" ? (
                              <Badge
                                variant={
                                  entry.searchStatus === "invalid" ? "destructive" : "warning"
                                }
                              >
                                search {entry.searchStatus}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {entry.failureCount ?? 0} kegagalan
                            {entry.lastUsedAt
                              ? ` · dipakai ${new Date(entry.lastUsedAt).toLocaleString("id-ID")}`
                              : ""}
                          </p>
                          {entry.status === "cooldown" && entry.cooldownUntil ? (
                            <p className="mt-1 text-[11px] text-warning">
                              Dicoba kembali otomatis setelah{" "}
                              {new Date(entry.cooldownUntil).toLocaleString("id-ID")}
                            </p>
                          ) : null}
                          {entry.searchStatus === "cooldown" && entry.searchCooldownUntil ? (
                            <p className="mt-1 text-[11px] text-warning">
                              Pencarian dicoba kembali setelah{" "}
                              {new Date(entry.searchCooldownUntil).toLocaleString("id-ID")}
                              {` · ${entry.searchFailureCount ?? 0} kegagalan search`}
                            </p>
                          ) : null}
                          {entry.searchVerificationMessage && entry.searchStatus !== "ready" ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {entry.searchVerificationMessage}
                            </p>
                          ) : null}
                          {entry.verificationMessage ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {entry.verificationMessage}
                            </p>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 shrink-0 text-destructive"
                          title={`Hapus slot ${sessionLabels[entry.id] ?? entry.label ?? entry.username}`}
                          aria-label={`Hapus slot ${sessionLabels[entry.id] ?? entry.label ?? entry.username}`}
                          onClick={() =>
                            setDialog({
                              kind: "confirm-clear",
                              sessionId: entry.id,
                              label: sessionLabels[entry.id] ?? entry.label ?? entry.username,
                            })
                          }
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    );
                  })}
                  {emptySessionSlots.map((_, index) => (
                    <div
                      key={`empty-session-slot-${sessionSlots.length + index + 1}`}
                      className="flex min-h-14 items-center justify-between gap-3 rounded-md border border-dashed border-border bg-background/40 px-3 py-2"
                    >
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground">
                          Slot {sessionSlots.length + index + 1}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          Siap diisi session baru.
                        </p>
                      </div>
                      <Badge variant="outline">kosong</Badge>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    Actor yang menggunakan session ini
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Session disimpan per platform dan diterapkan ke semua actor ID di bawah ini.
                  </p>
                </div>
                <Badge variant="info">
                  {actorsQuery.data?.length ?? selectedEngine?.actorCount ?? 0} actor
                </Badge>
              </div>
              {actorsQuery.isLoading ? (
                <div className="mt-3">
                  <LoadingState />
                </div>
              ) : (
                <div className="mt-3 grid max-h-40 gap-2 overflow-y-auto sm:grid-cols-2">
                  {(actorsQuery.data ?? []).map((actor) => (
                    <div
                      key={actor.actorId}
                      className="flex min-w-0 items-center justify-between gap-2 rounded-md bg-accent/30 px-2 py-1.5"
                    >
                      <code className="min-w-0 truncate text-[11px] text-primary">
                        {actor.actorId}
                      </code>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 shrink-0"
                        title={`Salin actor ID ${actor.actorId}`}
                        aria-label={`Salin actor ID ${actor.actorId}`}
                        onClick={() => copyActorId(actor.actorId)}
                      >
                        {copiedActorId === actor.actorId ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {session?.required === false ? (
              <EmptyState
                icon={<Check className="h-10 w-10 text-emerald-500" />}
                title="Session tidak diperlukan"
                description="Engine ini siap menjalankan actor publik tanpa login session."
              />
            ) : session?.supported === false ? (
              <EmptyState
                icon={<Cookie className="h-10 w-10 text-muted-foreground" />}
                title="Session manager belum tersedia"
                description="Engine upstream belum mengekspos endpoint session yang bisa dikelola SIOS."
              />
            ) : kind === "account-db" ? (
              <div className="space-y-3">
                <Label htmlFor="twitter-session-db">Twitter twscrape database</Label>
                <Input
                  id="twitter-session-db"
                  type="file"
                  accept=".db,.sqlite,.sqlite3,application/octet-stream"
                  onChange={(event) => onTwitterFile(event.target.files?.[0])}
                />
                {twitterFileName ? (
                  <p className="text-xs text-muted-foreground">{twitterFileName}</p>
                ) : null}
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label htmlFor="engine-session-label">Label session (opsional)</Label>
                  <Input
                    id="engine-session-label"
                    value={sessionLabel}
                    onChange={(event) => setSessionLabel(event.target.value)}
                    placeholder="Contoh: akun utama"
                  />
                  <p className="text-xs text-muted-foreground">
                    Hanya tersimpan di tampilan browser sebagai penanda slot cookie dan tidak
                    dikirim ke API.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="engine-session-json">
                    {kind === "session-json" ? "Session JSON" : "Cookie JSON"}
                  </Label>
                  <textarea
                    id="engine-session-json"
                    value={sessionText}
                    onChange={(event) => setSessionText(event.target.value)}
                    rows={14}
                    spellCheck={false}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
                  />
                  {requiredPlatformCookies(selectedPlatform).length ? (
                    <p className="text-xs text-muted-foreground">
                      Cookie wajib: {requiredPlatformCookies(selectedPlatform).join(", ")}. Export
                      setelah login dari domain platform yang dipilih.
                    </p>
                  ) : null}
                </div>
              </>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              {sessionManageable ? (
                <Button
                  variant="destructive"
                  className="gap-2"
                  onClick={() => setDialog({ kind: "confirm-clear" })}
                  disabled={clearSession.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                  Hapus Semua
                </Button>
              ) : null}
              {sessionManageable ? (
                <Button
                  className="gap-2"
                  onClick={requestSave}
                  disabled={!canSubmit || updateSession.isPending}
                >
                  <Upload className="h-4 w-4" />
                  {updateSession.isPending
                    ? "Menyimpan..."
                    : sessionCapacityReached
                      ? `Slot Penuh (${sessionSlotLimit}/${sessionSlotLimit})`
                      : "Tambah Session"}
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Status Detail</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="max-h-[32rem] overflow-auto rounded-md border border-border bg-background p-3 text-[11px] leading-5">
              {JSON.stringify(sessionDetails, null, 2)}
            </pre>
          </CardContent>
        </Card>
      </div>

      <AlertDialog
        open={dialog !== null}
        title={
          dialog?.kind === "confirm-save"
            ? "Simpan cookie session?"
            : dialog?.kind === "confirm-clear"
              ? "Hapus cookie session?"
              : dialog?.kind === "session-warning"
                ? dialog.title
                : dialog?.kind === "error"
                  ? dialog.title
                  : dialog?.kind === "success"
                    ? dialog.title
                    : ""
        }
        description={
          dialog?.kind === "confirm-save"
            ? `Cookie akan disimpan untuk ${selectedEngine?.displayName ?? selectedPlatform} dan digunakan oleh seluruh actor ID platform tersebut.`
            : dialog?.kind === "confirm-clear"
              ? dialog.sessionId
                ? `Slot ${dialog.label ?? "session"} akan dihapus. Jika slot ini aktif, engine langsung berpindah ke slot valid berikutnya.`
                : `Semua cookie ${selectedEngine?.displayName ?? selectedPlatform} akan dihapus dari engine.`
              : dialog?.kind === "session-warning"
                ? dialog.description
                : dialog?.kind === "error"
                  ? dialog.description
                  : dialog?.kind === "success"
                    ? dialog.description
                    : ""
        }
        confirmLabel={
          dialog?.kind === "confirm-save"
            ? "Simpan"
            : dialog?.kind === "confirm-clear"
              ? "Hapus"
              : dialog?.kind === "session-warning"
                ? "Mengerti"
                : dialog?.kind === "error"
                  ? "Coba Lagi"
                  : "Tutup"
        }
        tone={
          dialog?.kind === "confirm-clear"
            ? "destructive"
            : dialog?.kind === "error"
              ? "destructive"
              : dialog?.kind === "success"
                ? "success"
                : "default"
        }
        loading={updateSession.isPending || clearSession.isPending}
        hideCancel={
          dialog?.kind === "success" ||
          dialog?.kind === "session-warning" ||
          dialog?.kind === "error"
        }
        onConfirm={confirmDialog}
        onOpenChange={(open) => {
          if (!open && !updateSession.isPending && !clearSession.isPending) {
            setDialog(null);
          }
        }}
      />
    </div>
  );
}

function normalizeSessionLabel(value: string): string {
  return value.trim().replace(/^@+/, "");
}

function isLabelMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((item) => typeof item === "string")
  );
}

function readSessionLabels(key: string): Record<string, string> {
  if (typeof window === "undefined" || !key) return {};
  try {
    const stored = window.localStorage.getItem(key);
    const parsed = stored ? (JSON.parse(stored) as unknown) : {};
    return isLabelMap(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function persistSessionLabels(key: string, labels: Record<string, string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(labels));
  } catch {
    // Browser storage can be disabled; labels remain available in component state.
  }
}

function normalizeSessionPayload(kind: EngineSessionKind, parsed: unknown): unknown {
  if (kind === "cookies") {
    if (Array.isArray(parsed)) {
      return { cookies: parsed };
    }
    if (typeof parsed === "object" && parsed !== null && "cookies" in parsed) {
      return parsed as Record<string, unknown>;
    }
    throw new Error("Cookie JSON harus berupa array atau object dengan field cookies.");
  }
  return parsed;
}

function displaySessionDetails(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => displaySessionDetails(item));
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const displayed: Record<string, unknown> = {};
    for (const [key, nestedValue] of Object.entries(record)) {
      if (key === "label") {
        if (!Object.prototype.hasOwnProperty.call(record, "username")) {
          displayed.username = displaySessionDetails(nestedValue);
        }
        continue;
      }
      displayed[key] = displaySessionDetails(nestedValue);
    }
    return displayed;
  }
  return value;
}
