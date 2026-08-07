"use client";

import { useEffect } from "react";

const CHUNK_ERROR_PATTERNS = [
  "chunkloaderror",
  "failed to load chunk",
  "loading chunk",
  "dynamically imported module",
  "/_next/static/chunks/",
];

export function isChunkLoadError(reason: unknown) {
  const message =
    reason instanceof Error
      ? `${reason.name} ${reason.message}`
      : typeof reason === "string"
        ? reason
        : reason && typeof reason === "object" && "message" in reason
          ? String((reason as { message?: unknown }).message)
          : "";

  const normalized = message.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern));
}

async function clearBrowserCaches() {
  if (!("caches" in window)) return;
  const keys = await window.caches.keys();
  await Promise.all(keys.map((key) => window.caches.delete(key)));
}

export async function recoverFromChunkLoadError(reason: unknown): Promise<boolean> {
  if (!isChunkLoadError(reason)) return false;

  const lastReload = Number(window.sessionStorage.getItem("sios-chunk-reload-at") ?? "0");
  const now = Date.now();
  if (now - lastReload < 15_000) return false;

  window.sessionStorage.setItem("sios-chunk-reload-at", String(now));
  await clearBrowserCaches().catch(() => undefined);
  window.location.reload();
  return true;
}

export function ChunkReloadGuard() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (isChunkLoadError(event.error) || isChunkLoadError(event.message)) {
        event.preventDefault();
        void recoverFromChunkLoadError(event.error ?? event.message);
      }
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (isChunkLoadError(event.reason)) {
        event.preventDefault();
        void recoverFromChunkLoadError(event.reason);
      }
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);

  return null;
}
