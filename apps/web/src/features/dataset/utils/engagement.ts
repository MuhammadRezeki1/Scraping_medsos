export function formatViewMetric(value: number, compact = false): string {
  if (!Number.isFinite(value) || value <= 0) return "-";
  if (!compact) return value.toLocaleString("id-ID");
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} rb`;
  }
  return value.toLocaleString("id-ID");
}

export function viewMetricTitle(value: number): string | undefined {
  return value > 0 ? undefined : "Jumlah tayangan tidak disediakan oleh sumber platform";
}
