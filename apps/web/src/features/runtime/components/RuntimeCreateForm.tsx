"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { runtimeSchema, RuntimeFormValues } from "../schemas/runtime.schema";

interface RuntimeCreateFormProps {
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (values: RuntimeFormValues) => void;
}

export function RuntimeCreateForm({
  isSubmitting,
  onCancel,
  onSubmit,
}: RuntimeCreateFormProps) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RuntimeFormValues>({ resolver: zodResolver(runtimeSchema) });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Daftarkan Runtime</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-2">
            <Label htmlFor="runtime-code">Kode Runtime</Label>
            <Input id="runtime-code" placeholder="worker-primary" {...register("code")} />
            {errors.code ? <p className="text-xs text-destructive">{errors.code.message}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="runtime-name">Nama Runtime</Label>
            <Input id="runtime-name" {...register("name")} />
            {errors.name ? <p className="text-xs text-destructive">{errors.name.message}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="runtime-cpu">CPU awal (%)</Label>
            <Input id="runtime-cpu" type="number" {...register("cpuPercent")} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="runtime-memory">Memory awal (%)</Label>
            <Input id="runtime-memory" type="number" {...register("memoryPercent")} />
          </div>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Batal
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Menyimpan..." : "Daftarkan"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
