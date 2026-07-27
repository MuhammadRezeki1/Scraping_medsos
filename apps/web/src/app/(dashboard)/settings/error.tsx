"use client";

import { ErrorAlert } from "../../../components/common/ErrorAlert";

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
        title="Settings Error"
        message={error.message || "Failed to load system settings configuration."}
        onRetry={reset}
      />
    </div>
  );
}
