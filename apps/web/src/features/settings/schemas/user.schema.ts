import { z } from "zod";

export const userSchema = z.object({
  name: z.string().min(2, "Nama minimal 2 karakter").max(120),
  email: z.string().email("Email tidak valid"),
  password: z.string().min(8, "Password minimal 8 karakter"),
  role: z.enum(["Owner", "Administrator", "Operator", "Analyst", "Viewer"]),
});

export type UserFormValues = z.infer<typeof userSchema>;
