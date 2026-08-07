import { Cpu, Network, Radar } from "lucide-react";
import Image from "next/image";
import { LoginForm } from "../../features/auth/components/LoginForm";

export default function LoginPage() {
  return (
    <div className="grid h-[100dvh] grid-cols-1 overflow-hidden bg-[#050814] text-foreground lg:grid-cols-2">
      {/* Left Panel: Enterprise Intel Branding */}
      <div className="relative hidden min-h-0 flex-col justify-between overflow-hidden border-r border-primary/15 bg-[#080d1a] p-8 xl:p-10 lg:flex">
        {/* Subtle Background Mesh & Accent Gradient */}
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.018)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.018)_1px,transparent_1px)] bg-[size:36px_36px]" />
        <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-primary/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl" />

        {/* Brand Header */}
        <div className="relative z-10 flex items-center gap-3">
          <Image
            src="/brand/omega-emblem.png"
            alt="OMEGA Intelligence Engine"
            width={52}
            height={52}
            priority
            className="h-12 w-12 object-contain drop-shadow-[0_0_18px_rgba(212,175,55,0.2)]"
          />
          <div className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
            Intelligence Operation Portal
          </div>
        </div>

        {/* Value Proposition */}
        <div className="relative z-10 my-auto max-w-xl py-3">
          <div className="mb-4 flex justify-center">
            <Image
              src="/brand/omega-lockup.png"
              alt="O.M.E.G.A — Open-source Media Extraction and Graph Analytics"
              width={420}
              height={420}
              priority
              className="h-auto w-full max-w-[300px] object-contain drop-shadow-[0_22px_42px_rgba(0,0,0,0.5)] xl:max-w-[330px]"
            />
          </div>
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20">
              O.M.E.G.A Operation Portal v1.0
            </span>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Infrastruktur ekstraksi media terbuka, analitik graf, investigasi otomatis, dan
              analisis sentimen real-time untuk kebutuhan intelijen strategis.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-4">
            <Capability icon={Cpu} label="AI Intelligence" />
            <Capability icon={Network} label="Graph Analytics" />
            <Capability icon={Radar} label="Live Monitoring" />
          </div>
        </div>

        {/* Footer info */}
        <div className="text-xs text-muted-foreground relative z-10 flex items-center justify-between border-t border-border pt-4">
          <span className="flex flex-col gap-0.5">
            <span>&copy; 2026 O.M.E.G.A Intelligence Platform. All rights reserved.</span>
            <span>Version 1.0.0</span>
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            System Status: Operational
          </span>
        </div>
      </div>

      {/* Right Panel: Login Form */}
      <div className="relative flex min-h-0 flex-col items-center justify-center overflow-hidden bg-[#050814] p-5 sm:p-8 lg:p-10 xl:p-12">
        <div className="pointer-events-none absolute right-0 top-0 h-96 w-96 rounded-full bg-primary/[0.06] blur-3xl" />
        <div className="w-full max-w-md space-y-5">
          <div className="flex justify-center lg:hidden">
            <Image
              src="/brand/omega-lockup.png"
              alt="O.M.E.G.A"
              width={220}
              height={220}
              priority
              className="h-auto w-36 object-contain sm:w-40"
            />
          </div>
          <div className="space-y-2 text-center lg:text-left">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Masuk ke Sesi Operasional
            </h2>
            <p className="text-xs text-muted-foreground">
              Masukkan kredensial terverifikasi untuk mengaktifkan sesi kerja.
            </p>
          </div>

          {/* Login Form Component */}
          <div className="space-y-4 rounded-2xl border border-primary/20 bg-[#0b1020]/90 p-5 shadow-[0_24px_70px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-6">
            <LoginForm />
          </div>
        </div>
      </div>
    </div>
  );
}

function Capability({ icon: Icon, label }: { icon: typeof Cpu; label: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 text-center backdrop-blur">
      <Icon className="mx-auto h-4 w-4 text-primary" />
      <p className="mt-2 text-[10px] font-semibold text-slate-300">{label}</p>
    </div>
  );
}
