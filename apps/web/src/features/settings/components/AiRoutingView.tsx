"use client";

import { FormEvent, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Server,
  Trash2,
  XCircle,
} from "lucide-react";
import { Button } from "../../../components/ui/button";
import { AlertDialog } from "../../../components/ui/alert-dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { useAiRouting } from "../hooks/useSettings";

const initialForm = {
  name: "9Router Analyst",
  baseUrl: "https://9router.netkrida.cloud/v1",
  apiKey: "",
};

export function AiRoutingView() {
  const {
    routesQuery,
    createMutation,
    updateMutation,
    deleteMutation,
    testMutation,
    activateMutation,
    testAllMutation,
    discoverMutation,
  } = useAiRouting();
  const [form, setForm] = useState(initialForm);
  const [showKey, setShowKey] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [comboDrafts, setComboDrafts] = useState<Record<string, string>>({});
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMessage(null);
    try {
      const route = await createMutation.mutateAsync({ ...form, enabled: false });
      setForm((current) => ({ ...initialForm, baseUrl: current.baseUrl, apiKey: "" }));
      setMessage(
        route.availableCombos.length > 0
          ? `API key tersimpan terenkripsi. ${route.availableCombos.length} combo ditemukan; pilih satu combo yang akan diaktifkan.`
          : (route.lastTestMessage ?? "API key tersimpan, tetapi combo belum tersedia."),
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Konfigurasi gagal disimpan");
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Tambahkan konfigurasi 9Router</CardTitle>
          <CardDescription>
            Simpan API key terlebih dahulu. O.M.E.G.A akan mengambil combo langsung dari 9Router,
            memakai satu combo utama untuk schedule dan Analisis Ulang, lalu rolling otomatis ke
            combo sehat berikutnya saat kuota habis, akses ditolak, atau gateway bermasalah.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="grid gap-4 lg:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span>Nama konfigurasi</span>
              <Input
                value={form.name}
                maxLength={80}
                required
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span>Base URL</span>
              <Input
                type="url"
                value={form.baseUrl}
                required
                onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              />
            </label>
            <label className="space-y-1.5 text-sm lg:col-span-2">
              <span>API key</span>
              <div className="relative">
                <Input
                  type={showKey ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={500}
                  value={form.apiKey}
                  required
                  className="pr-10"
                  onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={showKey ? "Sembunyikan API key" : "Tampilkan API key"}
                  onClick={() => setShowKey((value) => !value)}
                  className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>
            <div className="flex items-center gap-3 lg:col-span-2">
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" />
                )}
                Simpan API key &amp; ambil combo
              </Button>
              {message && <p className="text-sm text-muted-foreground">{message}</p>}
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4">
        {routesQuery.isLoading && (
          <p className="text-sm text-muted-foreground">Memuat konfigurasi 9Router...</p>
        )}
        {routesQuery.error && (
          <p className="text-sm text-destructive">{routesQuery.error.message}</p>
        )}
        {routesQuery.data?.map((route) => (
          <Card key={route.id} className={route.enabled ? "border-primary/40" : "opacity-75"}>
            <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{route.name}</h3>
                  {route.managedBy === "environment" && (
                    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                      <Server className="h-3 w-3" /> VPS
                    </span>
                  )}
                  <span className="rounded-full border px-2 py-0.5 text-xs">
                    {route.combo || "Combo belum dipilih"}
                  </span>
                  <span
                    className={
                      route.enabled ? "text-xs text-emerald-500" : "text-xs text-muted-foreground"
                    }
                  >
                    {route.enabled ? "Aktif" : "Nonaktif"}
                  </span>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {route.baseUrl} · API key {route.maskedApiKey}
                </p>
                {route.lastTestMessage && (
                  <p
                    className={
                      route.lastTestStatus === "healthy"
                        ? "text-xs text-emerald-500"
                        : "text-xs text-destructive"
                    }
                  >
                    {route.lastTestStatus === "healthy" && (
                      <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />
                    )}
                    {route.lastTestMessage}
                  </p>
                )}
                {route.quotaMessage && (
                  <p
                    className={
                      route.quotaStatus === "exhausted" || route.quotaStatus === "auth_failed"
                        ? "text-xs text-destructive"
                        : route.quotaStatus === "rate_limited"
                          ? "text-xs text-amber-500"
                          : "text-xs text-emerald-500"
                    }
                  >
                    {route.quotaMessage}
                  </p>
                )}
                {route.enabled &&
                  route.comboHealth.filter((item) => item.status === "healthy").length > 1 && (
                    <p className="text-xs text-emerald-500">
                      Rolling siap:{" "}
                      {route.comboHealth.filter((item) => item.status === "healthy").length - 1}{" "}
                      combo sehat cadangan.
                    </p>
                  )}
                <label className="block max-w-xl space-y-1 pt-2 text-xs">
                  <span className="text-muted-foreground">Combo dari API key ini</span>
                  <select
                    value={comboDrafts[route.id] ?? route.combo}
                    disabled={route.availableCombos.length === 0 || updateMutation.isPending}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    onChange={(event) =>
                      setComboDrafts((current) => ({
                        ...current,
                        [route.id]: event.target.value,
                      }))
                    }
                  >
                    <option value="">Pilih combo</option>
                    {route.availableCombos.map((combo) => {
                      const health = route.comboHealth.find((item) => item.combo === combo);
                      const suffix =
                        health?.status === "healthy"
                          ? " - sehat"
                          : health?.status === "failed"
                            ? " - gagal"
                            : " - belum diuji";
                      return (
                        <option key={combo} value={combo}>
                          {combo}
                          {suffix}
                        </option>
                      );
                    })}
                  </select>
                  {route.availableCombos.length === 0 && (
                    <span className="block text-destructive">
                      Tidak ada combo aktif dari API key ini. Periksa key atau sinkronkan ulang.
                    </span>
                  )}
                </label>
                {route.comboHealth.length > 0 && (
                  <div className="mt-3 grid max-w-xl gap-1 border-t pt-3">
                    {route.comboHealth.map((health) => (
                      <div
                        key={health.combo}
                        className="grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-xs"
                      >
                        <span className="truncate font-medium">{health.combo}</span>
                        <span
                          title={health.message ?? undefined}
                          className={
                            health.status === "healthy"
                              ? "inline-flex items-center gap-1 text-emerald-500"
                              : health.status === "failed"
                                ? "inline-flex items-center gap-1 text-destructive"
                                : "inline-flex items-center gap-1 text-muted-foreground"
                          }
                        >
                          {health.status === "healthy" ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : health.status === "failed" ? (
                            <XCircle className="h-3.5 w-3.5" />
                          ) : (
                            <Activity className="h-3.5 w-3.5" />
                          )}
                          {health.status === "healthy"
                            ? `Sehat${health.latencyMs ? ` ${health.latencyMs} ms` : ""}`
                            : health.status === "failed"
                              ? "Gagal"
                              : "Belum diuji"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!(comboDrafts[route.id] ?? route.combo) || activateMutation.isPending}
                  onClick={async () => {
                    const combo = comboDrafts[route.id] ?? route.combo;
                    if (!combo) return;
                    setMessage(`Menguji inferensi JSON ${combo} sebelum mengaktifkannya...`);
                    try {
                      const tested = await activateMutation.mutateAsync({ id: route.id, combo });
                      setComboDrafts((current) => {
                        const next = { ...current };
                        delete next[route.id];
                        return next;
                      });
                      setMessage(
                        tested.lastTestMessage ?? `Combo ${combo} aktif pada ${route.name}.`,
                      );
                    } catch (error) {
                      setMessage(error instanceof Error ? error.message : "Combo gagal diterapkan");
                    }
                  }}
                >
                  {activateMutation.isPending && activateMutation.variables?.id === route.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Terapkan combo
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={testAllMutation.isPending}
                  onClick={async () => {
                    setMessage(`Menguji semua combo pada ${route.name}...`);
                    try {
                      const tested = await testAllMutation.mutateAsync(route.id);
                      setMessage(tested.lastTestMessage ?? "Pemeriksaan semua combo selesai.");
                    } catch (error) {
                      setMessage(
                        error instanceof Error ? error.message : "Pemeriksaan combo gagal",
                      );
                    }
                  }}
                >
                  {testAllMutation.isPending && testAllMutation.variables === route.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Activity className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Uji semua
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={testMutation.isPending}
                  onClick={async () => {
                    setMessage(`Menguji koneksi ${route.name} dan combo ${route.combo}...`);
                    try {
                      const tested = await testMutation.mutateAsync(route.id);
                      setMessage(tested.lastTestMessage ?? `Koneksi ${route.name} berhasil diuji.`);
                    } catch (error) {
                      setMessage(
                        error instanceof Error
                          ? error.message
                          : `Koneksi ${route.name} gagal diuji.`,
                      );
                    }
                  }}
                >
                  {testMutation.isPending && testMutation.variables === route.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {testMutation.isPending && testMutation.variables === route.id
                    ? "Menguji..."
                    : "Uji"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={discoverMutation.isPending}
                  onClick={async () => {
                    setMessage(`Mengambil daftar combo ${route.name}...`);
                    try {
                      const discovered = await discoverMutation.mutateAsync(route.id);
                      setMessage(
                        discovered.availableCombos.length > 0
                          ? `${discovered.availableCombos.length} combo tersedia.`
                          : (discovered.lastTestMessage ?? "Combo tidak tersedia."),
                      );
                    } catch (error) {
                      setMessage(
                        error instanceof Error ? error.message : "Sinkronisasi combo gagal",
                      );
                    }
                  }}
                >
                  {discoverMutation.isPending && discoverMutation.variables === route.id ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Sinkronkan combo
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    updateMutation.isPending ||
                    (!route.enabled &&
                      route.comboHealth.find((item) => item.combo === route.combo)?.status !==
                        "healthy")
                  }
                  onClick={() =>
                    updateMutation.mutate({ id: route.id, input: { enabled: !route.enabled } })
                  }
                >
                  <Power className="mr-1.5 h-3.5 w-3.5" />{" "}
                  {route.enabled ? "Nonaktifkan" : "Aktifkan"}
                </Button>
                {route.deletable && (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={deleteMutation.isPending}
                    onClick={() => setPendingDelete({ id: route.id, name: route.name })}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Hapus
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
        {routesQuery.data?.length === 0 && (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Belum ada konfigurasi 9Router.
          </p>
        )}
      </div>
      <AlertDialog
        open={pendingDelete !== null}
        title="Hapus konfigurasi AI?"
        description={`Konfigurasi ${pendingDelete?.name ?? "AI"} akan dihapus permanen.`}
        confirmLabel="Hapus konfigurasi"
        tone="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (!pendingDelete) return;
          deleteMutation.mutate(pendingDelete.id, { onSuccess: () => setPendingDelete(null) });
        }}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null);
        }}
      />
    </div>
  );
}
