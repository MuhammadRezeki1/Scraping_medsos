"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema, LoginInput } from "../schemas/login.schema";
import { useAuth } from "../hooks/useAuth";
import { useRouter } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { AlertCircle, Lock, Mail, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert";

export function LoginForm() {
  const { login, isLoading, error } = useAuth();
  const router = useRouter();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "operator@sios.local",
      password: "Operator@123",
      rememberMe: true,
    },
  });

  const onSubmit = async (data: LoginInput) => {
    try {
      await login(data);
      router.push("/dashboard");
    } catch {
      // Error handled by useAuth state
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 w-full">
      {error && (
        <Alert variant="destructive" className="py-2.5">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      {/* Email Field */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-foreground">
          Email Institusi / Operasional
        </label>
        <div className="relative">
          <Mail className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            {...register("email")}
            type="email"
            placeholder="nama@sios.local"
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all"
          />
        </div>
        {errors.email && (
          <p className="text-[11px] font-medium text-destructive">
            {errors.email.message}
          </p>
        )}
      </div>

      {/* Password Field */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-foreground">
            Kata Sandi
          </label>
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              alert("Gunakan akun demo yang tersedia atau hubungi Administrator Sistem.");
            }}
            className="text-xs text-primary hover:underline font-medium"
          >
            Lupa kata sandi?
          </a>
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            {...register("password")}
            type="password"
            placeholder="••••••••"
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all"
          />
        </div>
        {errors.password && (
          <p className="text-[11px] font-medium text-destructive">
            {errors.password.message}
          </p>
        )}
      </div>

      {/* Remember me */}
      <div className="flex items-center space-x-2 pt-1">
        <input
          {...register("rememberMe")}
          id="rememberMe"
          type="checkbox"
          className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
        />
        <label htmlFor="rememberMe" className="text-xs text-muted-foreground select-none cursor-pointer">
          Ingat sesi masuk di perangkat ini
        </label>
      </div>

      {/* Submit Button */}
      <Button
        type="submit"
        disabled={isLoading}
        className="w-full py-2.5 text-sm font-semibold shadow-md"
      >
        {isLoading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Memverifikasi Kredensial...
          </>
        ) : (
          "Masuk ke Portal SIOS"
        )}
      </Button>
    </form>
  );
}
