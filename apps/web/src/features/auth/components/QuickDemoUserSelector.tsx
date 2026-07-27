"use client";

import { MOCK_DEMO_USERS } from "../services/mock-user.repo";
import { useAuth } from "../hooks/useAuth";
import { Shield, User, Check } from "lucide-react";
import { useRouter } from "next/navigation";

export function QuickDemoUserSelector() {
  const { user, loginAsDemo, isLoading } = useAuth();
  const router = useRouter();

  const handleSelectDemo = async (email: string) => {
    try {
      await loginAsDemo(email);
      router.push("/dashboard");
    } catch {
      // Error handled by useAuth state
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center gap-2 mb-3 pb-2 border-b border-border">
        <Shield className="h-4 w-4 text-primary" />
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          SIOS Quick Persona Switcher (Dev Mode)
        </h3>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        {MOCK_DEMO_USERS.map((demo) => {
          const isActive = user?.email.toLowerCase() === demo.email.toLowerCase();

          return (
            <button
              key={demo.email}
              disabled={isLoading}
              onClick={() => handleSelectDemo(demo.email)}
              className={`flex flex-col items-start p-2.5 rounded-lg border text-left transition-all relative ${
                isActive
                  ? "border-primary bg-primary/10 text-primary font-medium shadow-sm ring-1 ring-primary"
                  : "border-border bg-background hover:bg-accent text-foreground"
              }`}
            >
              {isActive && (
                <div className="absolute top-2 right-2">
                  <Check className="h-3.5 w-3.5 text-primary" />
                </div>
              )}
              <div className="flex items-center gap-1.5 mb-1">
                <User className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-bold truncate max-w-[110px]">
                  {demo.role}
                </span>
              </div>
              <span className="text-[11px] text-muted-foreground truncate w-full">
                {demo.name.split(" ")[0]}
              </span>
              <span className="text-[10px] text-primary/80 font-mono mt-1">
                {demo.workspaceName.substring(0, 16)}...
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
