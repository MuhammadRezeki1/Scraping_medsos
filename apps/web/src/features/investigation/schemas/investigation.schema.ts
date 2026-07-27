import { z } from "zod";

export const investigationSchema = z.object({
  title: z.string().min(3, "Judul minimal 3 karakter").max(160),
  description: z.string().max(2000).optional(),
  platform: z.enum(["twitter", "instagram", "tiktok", "facebook", "linkedin", "youtube", "news"]),
  target: z.string().min(1, "Target wajib diisi").max(500),
});

export type InvestigationFormValues = z.infer<typeof investigationSchema>;
