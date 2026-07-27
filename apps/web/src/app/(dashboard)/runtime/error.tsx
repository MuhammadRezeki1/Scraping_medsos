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
        title="Runtime Cluster Error"
        message={error.message || "Failed to retrieve runtime cluster state."}
        onRetry={reset}
      />
    </div>
  );
}
