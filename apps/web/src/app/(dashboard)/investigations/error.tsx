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
        title="Failed to load investigations"
        message={error.message || "An error occurred while loading investigation items."}
        onRetry={reset}
      />
    </div>
  );
}
