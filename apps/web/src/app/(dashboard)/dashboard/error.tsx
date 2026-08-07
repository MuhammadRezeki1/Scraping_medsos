"use client";

import { ErrorAlert } from "../../../components/common/ErrorAlert";

function isChunkError(error: Error) {
  const message = `${error.name} ${error.message}`.toLowerCase();
  return (
    message.includes("chunkloaderror") ||
    message.includes("failed to load chunk") ||
    message.includes("loading chunk") ||
    message.includes("/_next/static/chunks/")
  );
}

async function recoverFromChunkError() {
  if ("caches" in window) {
    const keys = await window.caches.keys();
    await Promise.all(keys.map((key) => window.caches.delete(key)));
  }
  window.location.reload();
}

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="py-8">
      <ErrorAlert
        title="Dashboard Loading Failure"
        message={error.message || "Failed to load SIOS Dashboard data."}
        onRetry={() => {
          if (isChunkError(error)) {
            void recoverFromChunkError();
            return;
          }
          reset();
        }}
      />
    </div>
  );
}
