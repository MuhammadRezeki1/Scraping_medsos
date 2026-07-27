import { z } from "zod";

export const browserSessionSchema = z.object({
  browserId: z.string().min(1, "Browser wajib dipilih"),
  investigationId: z.string().min(1, "Investigation wajib dipilih"),
  targetDomain: z.string().max(255).optional(),
});

export type BrowserSessionFormValues = z.infer<typeof browserSessionSchema>;
