import { z } from "zod";

export const runtimeSchema = z.object({
  code: z
    .string()
    .min(2, "Kode minimal 2 karakter")
    .max(80)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Gunakan huruf kecil, angka, - atau _"),
  name: z.string().min(3, "Nama minimal 3 karakter").max(100),
  cpuPercent: z.coerce.number().min(0).max(100).optional(),
  memoryPercent: z.coerce.number().min(0).max(100).optional(),
});

export type RuntimeFormValues = z.infer<typeof runtimeSchema>;
