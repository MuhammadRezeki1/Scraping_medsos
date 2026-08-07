"use client";

import { useEffect } from "react";
import { ErrorAlert } from "../../../components/common/ErrorAlert";
import {
  isChunkLoadError,
  recoverFromChunkLoadError,
} from "../../../components/common/ChunkReloadGuard";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const staleChunk = isChunkLoadError(error);

  useEffect(() => {
    if (staleChunk) void recoverFromChunkLoadError(error);
  }, [error, staleChunk]);

  return (
    <ErrorAlert
      title={staleChunk ? "Versi aplikasi sedang diperbarui" : "Laporan harian gagal dimuat"}
      message={
        staleChunk
          ? "Aset lama terdeteksi. OMEGA sedang memuat versi terbaru secara otomatis."
          : error.message
      }
      onRetry={() => {
        if (staleChunk) window.location.reload();
        else reset();
      }}
    />
  );
}
