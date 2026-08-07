"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { reportSchema, ReportFormValues } from "../schemas/report.schema";

interface ReportCreateFormProps {
  investigations: Array<{ id: string; title: string }>;
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (values: ReportFormValues) => void;
  defaultInvestigationId?: string;
  defaultTitle?: string;
  defaultSummary?: string;
  title?: string;
  submitLabel?: string;
}

export function ReportCreateForm({
  investigations,
  isSubmitting,
  onCancel,
  onSubmit,
  defaultInvestigationId = "",
  defaultTitle = "",
  defaultSummary = "",
  title = "Buat Laporan",
  submitLabel = "Simpan Laporan Final",
}: ReportCreateFormProps) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ReportFormValues>({
    resolver: zodResolver(reportSchema),
    defaultValues: {
      investigationId: defaultInvestigationId,
      summary: defaultSummary,
      title: defaultTitle,
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-2">
            <Label htmlFor="report-investigation">Investigation</Label>
            <select
              id="report-investigation"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              {...register("investigationId")}
            >
              <option value="" disabled>Pilih investigation</option>
              {investigations.map((investigation) => (
                <option key={investigation.id} value={investigation.id}>
                  {investigation.title}
                </option>
              ))}
            </select>
            {errors.investigationId ? (
              <p className="text-xs text-destructive">{errors.investigationId.message}</p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-title">Judul</Label>
            <Input id="report-title" {...register("title")} />
            {errors.title ? <p className="text-xs text-destructive">{errors.title.message}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-summary">Ringkasan</Label>
            <textarea
              id="report-summary"
              className="min-h-28 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...register("summary")}
            />
            {errors.summary ? (
              <p className="text-xs text-destructive">{errors.summary.message}</p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Batal
            </Button>
            <Button type="submit" disabled={isSubmitting || investigations.length === 0}>
              {isSubmitting ? "Menyimpan..." : submitLabel}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
