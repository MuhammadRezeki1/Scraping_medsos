import { Shield, Eye, Cpu } from "lucide-react";
import { LoginForm } from "../../features/auth/components/LoginForm";
import { QuickDemoUserSelector } from "../../features/auth/components/QuickDemoUserSelector";

export default function LoginPage() {
  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-background text-foreground">
      {/* Left Panel: Enterprise Intel Branding */}
      <div className="hidden lg:flex flex-col justify-between p-12 bg-card border-r border-border relative overflow-hidden">
        {/* Subtle Background Mesh & Accent Gradient */}
        <div className="absolute -top-32 -left-32 w-96 h-96 bg-primary/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-primary/5 rounded-full blur-3xl pointer-events-none" />

        {/* Brand Header */}
        <div className="flex items-center gap-3 relative z-10">
          <div className="flex items-center justify-center h-11 w-11 rounded-xl bg-primary text-primary-foreground font-bold shadow-lg">
            <Shield className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">SIOS</h1>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
              Social Intelligence Operation System
            </p>
          </div>
        </div>

        {/* Value Proposition */}
        <div className="space-y-6 max-w-md relative z-10 my-auto py-12">
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20">
              Enterprise Operation Portal v1.0
            </span>
            <h2 className="text-3xl font-extrabold tracking-tight leading-tight text-foreground">
              Platform Intelijen Media Sosial Terpadu & Terenskripsi
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Infrastruktur pengumpulan data, investigasi otomatis, serta analisis sentimen real-time skala enterprise untuk kebutuhan keamanan dan intelijen strategis.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-4">
            <div className="p-3.5 rounded-xl border border-border bg-background/60 backdrop-blur space-y-1">
              <Eye className="h-5 w-5 text-primary" />
              <h3 className="text-xs font-bold text-foreground">OSINT Automation</h3>
              <p className="text-[11px] text-muted-foreground">Pengumpulan bukti digital secara terstruktur</p>
            </div>
            <div className="p-3.5 rounded-xl border border-border bg-background/60 backdrop-blur space-y-1">
              <Cpu className="h-5 w-5 text-primary" />
              <h3 className="text-xs font-bold text-foreground">AI Intelligence</h3>
              <p className="text-[11px] text-muted-foreground">Pemrosesan NLP & sintesis narasi otomatis</p>
            </div>
          </div>
        </div>

        {/* Footer info */}
        <div className="text-xs text-muted-foreground relative z-10 flex items-center justify-between border-t border-border pt-4">
          <span>&copy; {new Date().getFullYear()} SIOS Enterprise Operating System</span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            System Status: Operational
          </span>
        </div>
      </div>

      {/* Right Panel: Login Form & Persona Switcher */}
      <div className="flex flex-col justify-center items-center p-6 sm:p-12 lg:p-16 space-y-8 bg-background">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-2 text-center lg:text-left">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Masuk ke Sesi Operasional
            </h2>
            <p className="text-xs text-muted-foreground">
              Masukkan kredensial terverifikasi untuk mengaktifkan sesi kerja.
            </p>
          </div>

          {/* Login Form Component */}
          <div className="p-6 rounded-2xl border border-border bg-card shadow-sm space-y-4">
            <LoginForm />
          </div>

          {process.env.NODE_ENV !== "production" ? <QuickDemoUserSelector /> : null}
        </div>
      </div>
    </div>
  );
}
