"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema, LoginInput } from "../schemas/login.schema";
import { useAuth } from "../hooks/useAuth";
import { useRouter } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { AlertCircle, Eye, EyeOff, Lock, Mail, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { AlertDialog } from "../../../components/ui/alert-dialog";

export function LoginForm() {
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [capsLock, setCapsLock] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [loadingLabel, setLoadingLabel] = useState("Memverifikasi Kredensial...");
  const [helpOpen, setHelpOpen] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const { login, isLoading } = useAuth();
  const router = useRouter();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
      rememberMe: false,
    },
  });

  useEffect(() => () => requestRef.current?.abort(), []);

  const onSubmit = useCallback(
    async (data: LoginInput) => {
      if (submittingRef.current) return;

      submittingRef.current = true;
      setIsSubmitting(true);
      setLoginError(null);
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      const retryDelays = [0, 1_000, 2_000, 4_000, 8_000, 15_000];
      const retryDelay = retryDelays[Math.min(failedAttempts, retryDelays.length - 1)] ?? 15_000;
      const startedAt = Date.now();

      try {
        if (retryDelay > 0) {
          setLoadingLabel(`Perlindungan percobaan aktif (${retryDelay / 1_000} dtk)...`);
          await waitFor(retryDelay, controller.signal);
        }
        setLoadingLabel("Memverifikasi kredensial...");
        await login({ ...data, email: data.email.trim() }, controller.signal);
        await waitFor(Math.max(0, 900 - (Date.now() - startedAt)), controller.signal);
        setLoadingLabel("Mengamankan sesi...");
        await waitFor(180, controller.signal);
        setLoadingLabel("Menyiapkan workspace...");
        await waitFor(180, controller.signal);
        router.push("/dashboard");
      } catch {
        if (controller.signal.aborted) return;
        await waitFor(Math.max(0, 900 - (Date.now() - startedAt)), controller.signal);
        setFailedAttempts((count) => count + 1);
        setLoginError("Kredensial tidak valid. Silakan periksa kembali.");
      } finally {
        if (requestRef.current === controller) {
          requestRef.current = null;
          submittingRef.current = false;
          setIsSubmitting(false);
          setLoadingLabel("Memverifikasi Kredensial...");
        }
      }
    },
    [failedAttempts, login, router],
  );

  const busy = isLoading || isSubmitting;
  const passwordField = register("password");
  const submitForm = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      void handleSubmit(onSubmit)(event);
    },
    [handleSubmit, onSubmit],
  );

  return (
    <form onSubmit={submitForm} className="space-y-4 w-full">
      {loginError && (
        <Alert variant="destructive" className="py-2.5">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="text-xs">{loginError}</AlertDescription>
        </Alert>
      )}

      {/* Email Field */}
      <div className="space-y-1.5">
        <label htmlFor="login-email" className="text-xs font-semibold text-foreground">
          Email Institusi / Operasional
        </label>
        <div className="relative">
          <Mail className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            {...register("email")}
            id="login-email"
            type="email"
            autoComplete="username"
            disabled={busy}
            placeholder="nama@sios.local"
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all"
          />
        </div>
        {errors.email && (
          <p className="text-[11px] font-medium text-destructive">{errors.email.message}</p>
        )}
      </div>

      {/* Password Field */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="login-password" className="text-xs font-semibold text-foreground">
            Kata Sandi
          </label>
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setHelpOpen(true);
            }}
            className="text-xs text-primary hover:underline font-medium"
          >
            Lupa kata sandi?
          </a>
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            {...passwordField}
            id="login-password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            disabled={busy}
            onKeyDown={(event) => setCapsLock(event.getModifierState("CapsLock"))}
            onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
            onBlur={(event) => {
              passwordField.onBlur(event);
              setCapsLock(false);
            }}
            placeholder="••••••••"
            className="w-full rounded-lg border border-input bg-background pl-9 pr-10 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => setShowPassword((visible) => !visible)}
            className="absolute right-3 top-2.5 text-muted-foreground transition-colors hover:text-foreground"
            aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
            aria-pressed={showPassword}
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        {errors.password && (
          <p className="text-[11px] font-medium text-destructive">{errors.password.message}</p>
        )}
        {capsLock && !errors.password && (
          <p className="text-[11px] font-medium text-amber-400" role="status">
            Caps Lock sedang aktif.
          </p>
        )}
      </div>

      {/* Remember me */}
      <div className="flex items-center space-x-2 pt-1">
        <input
          {...register("rememberMe")}
          id="rememberMe"
          type="checkbox"
          disabled={busy}
          className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
        />
        <label
          htmlFor="rememberMe"
          className="text-xs text-muted-foreground select-none cursor-pointer"
        >
          Ingat sesi masuk di perangkat ini
        </label>
      </div>

      {/* Submit Button */}
      <Button
        type="submit"
        disabled={busy}
        className="w-full py-2.5 text-sm font-semibold shadow-md"
      >
        {busy ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {loadingLabel}
          </>
        ) : (
          "Masuk ke Portal O.M.E.G.A"
        )}
      </Button>
      <AlertDialog
        open={helpOpen}
        title="Bantuan kata sandi"
        description="Gunakan akun demo yang tersedia atau hubungi Administrator Sistem."
        confirmLabel="Tutup"
        hideCancel
        onConfirm={() => setHelpOpen(false)}
        onOpenChange={setHelpOpen}
      />
    </form>
  );
}

function waitFor(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Permintaan dibatalkan", "AbortError"));
      return;
    }

    const timeoutId = window.setTimeout(resolve, milliseconds);
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timeoutId);
        reject(new DOMException("Permintaan dibatalkan", "AbortError"));
      },
      { once: true },
    );
  });
}
