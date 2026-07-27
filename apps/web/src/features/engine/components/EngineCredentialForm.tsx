"use client";

import type { EngineActor, SourcePlatform } from "@sios/engine-contracts";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import { useForm } from "react-hook-form";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import {
  engineCredentialSchema,
  type EngineCredentialFormValues,
} from "../schemas/engine-credential.schema";

const AVAILABLE_SCOPES = [
  { value: "engine.execute", label: "Execute" },
  { value: "engine.status", label: "Status" },
  { value: "engine.result.read", label: "Read result" },
] as const;

interface EngineCredentialFormProps {
  platform: SourcePlatform;
  actors: EngineActor[];
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (values: EngineCredentialFormValues) => void;
}

export function EngineCredentialForm({
  platform,
  actors,
  isSubmitting,
  onCancel,
  onSubmit,
}: EngineCredentialFormProps) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<EngineCredentialFormValues>({
    resolver: zodResolver(engineCredentialSchema),
    defaultValues: {
      actorIds: [],
      scope: [
        "engine.execute",
        "engine.status",
        "engine.result.read",
      ],
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <KeyRound className="h-4 w-4 text-primary" />
          Buat API Key Actor
          <Badge variant="info">{platform}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-5" onSubmit={handleSubmit(onSubmit)}>
          <div className="space-y-2">
            <Label htmlFor="credential-name">Nama integrasi</Label>
            <Input
              id="credential-name"
              placeholder="contoh: SIOS Instagram Search"
              {...register("name")}
            />
            {errors.name ? (
              <p className="text-xs text-destructive">
                {errors.name.message}
              </p>
            ) : null}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Actor yang diizinkan</legend>
            <div className="grid max-h-64 gap-2 overflow-y-auto rounded-md border border-border p-3 md:grid-cols-2">
              {actors.map((actor) => (
                <label
                  key={actor.actorId}
                  className="flex items-start gap-2 text-xs"
                >
                  <input
                    type="checkbox"
                    value={actor.actorId}
                    className="mt-0.5 h-4 w-4 accent-primary"
                    {...register("actorIds")}
                  />
                  <span>
                    <span className="block font-semibold text-foreground">
                      {actor.name}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {actor.actorId}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {errors.actorIds ? (
              <p className="text-xs text-destructive">
                {errors.actorIds.message}
              </p>
            ) : null}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Scope API</legend>
            <div className="flex flex-wrap gap-4 rounded-md border border-border p-3">
              {AVAILABLE_SCOPES.map((scope) => (
                <label
                  key={scope.value}
                  className="flex items-center gap-2 text-xs"
                >
                  <input
                    type="checkbox"
                    value={scope.value}
                    className="h-4 w-4 accent-primary"
                    {...register("scope")}
                  />
                  {scope.label}
                </label>
              ))}
            </div>
            {errors.scope ? (
              <p className="text-xs text-destructive">
                {errors.scope.message}
              </p>
            ) : null}
          </fieldset>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Batal
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Membuat..." : "Buat API Key"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
