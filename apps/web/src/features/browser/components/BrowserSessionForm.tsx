"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import {
  browserSessionSchema,
  BrowserSessionFormValues,
} from "../schemas/browser.schema";
import type { BrowserRegistryItem } from "../types/browser.types";

interface BrowserSessionFormProps {
  browsers: BrowserRegistryItem[];
  investigations: Array<{ id: string; title: string }>;
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (values: BrowserSessionFormValues) => void;
}

export function BrowserSessionForm({
  browsers,
  investigations,
  isSubmitting,
  onCancel,
  onSubmit,
}: BrowserSessionFormProps) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<BrowserSessionFormValues>({
    resolver: zodResolver(browserSessionSchema),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Buka Browser Session</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-2">
            <Label htmlFor="browser-id">Browser</Label>
            <select
              id="browser-id"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              defaultValue=""
              {...register("browserId")}
            >
              <option value="" disabled>Pilih browser tersedia</option>
              {browsers.map((browser) => (
                <option key={browser.id} value={browser.id}>
                  {browser.name} ({browser.code})
                </option>
              ))}
            </select>
            {errors.browserId ? <p className="text-xs text-destructive">{errors.browserId.message}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="browser-investigation">Investigation</Label>
            <select
              id="browser-investigation"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              defaultValue=""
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
            <Label htmlFor="browser-domain">Target Domain</Label>
            <Input id="browser-domain" placeholder="instagram.com" {...register("targetDomain")} />
            {errors.targetDomain ? (
              <p className="text-xs text-destructive">{errors.targetDomain.message}</p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Batal
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || browsers.length === 0 || investigations.length === 0}
            >
              {isSubmitting ? "Membuka..." : "Buka Session"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
