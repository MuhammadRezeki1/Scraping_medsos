"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { investigationSchema, InvestigationFormValues } from "../schemas/investigation.schema";

interface InvestigationCreateFormProps {
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (values: InvestigationFormValues) => void;
}

export function InvestigationCreateForm({
  isSubmitting,
  onCancel,
  onSubmit,
}: InvestigationCreateFormProps) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<InvestigationFormValues>({
    resolver: zodResolver(investigationSchema),
    defaultValues: { platform: "instagram" },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Buat Investigasi</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="investigation-title">Judul</Label>
            <Input id="investigation-title" {...register("title")} />
            {errors.title ? (
              <p className="text-xs text-destructive">{errors.title.message}</p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="investigation-platform">Platform</Label>
            <select
              id="investigation-platform"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              {...register("platform")}
            >
              <option value="facebook">Facebook</option>
              <option value="instagram">Instagram</option>
              <option value="linkedin">LinkedIn</option>
              <option value="youtube">YouTube</option>
              <option value="twitter">Twitter/X</option>
              <option value="tiktok">TikTok</option>
              <option value="news">News</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="investigation-target">Target</Label>
            <Input id="investigation-target" {...register("target")} />
            {errors.target ? (
              <p className="text-xs text-destructive">{errors.target.message}</p>
            ) : null}
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="investigation-description">Deskripsi</Label>
            <Input id="investigation-description" {...register("description")} />
          </div>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Batal
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Menyimpan..." : "Simpan"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
