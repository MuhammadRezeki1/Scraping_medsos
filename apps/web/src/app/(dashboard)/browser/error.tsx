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
        title="Browser Pool Error"
        message={error.message || "Failed to load browser pool information."}
        onRetry={reset}
      />
    </div>
  );
}
