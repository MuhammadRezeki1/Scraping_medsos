"use client";

import { ErrorAlert } from "../../../components/common/ErrorAlert";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return <ErrorAlert title="Monitoring gagal dimuat" message={error.message} onRetry={reset} />;
}
