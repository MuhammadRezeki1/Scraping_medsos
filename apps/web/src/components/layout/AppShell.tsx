"use client";

import React from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { Breadcrumb } from "./Breadcrumb";
import { Footer } from "./Footer";
import { useSidebarStore } from "../../stores/sidebar.store";
import { cn } from "../../lib/utils";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { isCollapsed } = useSidebarStore();

  return (
    <div className="min-h-screen bg-background flex flex-col font-sans antialiased text-foreground">
      {/* Sidebar Navigation */}
      <Sidebar />

      {/* Main Layout Area */}
      <div
        className={cn(
          "flex flex-1 flex-col transition-all duration-300 ease-in-out min-h-screen",
          isCollapsed ? "lg:pl-16" : "lg:pl-64"
        )}
      >
        {/* Sticky Header */}
        <Header />

        {/* Page Content Container */}
        <main className="flex-1 w-full max-w-[1600px] mx-auto p-4 sm:p-6 lg:p-8">
          <Breadcrumb />
          {children}
        </main>

        {/* Footer */}
        <Footer />
      </div>
    </div>
  );
}
