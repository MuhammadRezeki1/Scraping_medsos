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
        title="Dashboard Loading Failure"
        message={error.message || "Failed to load SIOS Dashboard data."}
        onRetry={reset}
      />
    </div>
  );
}
