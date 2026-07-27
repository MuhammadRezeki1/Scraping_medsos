import { z } from "zod";

export const engineCredentialSchema = z.object({
  name: z.string().min(3, "Nama minimal 3 karakter").max(120),
  actorIds: z.array(z.string()).min(1, "Pilih minimal satu actor"),
  scope: z.array(z.string()).min(1, "Pilih minimal satu scope"),
});

export type EngineCredentialFormValues = z.infer<typeof engineCredentialSchema>;
