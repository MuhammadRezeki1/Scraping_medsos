import { z } from "zod";

export const reportSchema = z.object({
  investigationId: z.string().min(1, "Investigation wajib dipilih"),
  title: z.string().min(3, "Judul minimal 3 karakter").max(180),
  summary: z.string().min(1, "Ringkasan wajib diisi").max(5000),
});

export type ReportFormValues = z.infer<typeof reportSchema>;
