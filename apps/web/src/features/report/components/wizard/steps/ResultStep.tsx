"use client";

import { CheckCircle } from "lucide-react";
import { Button } from "../../../../../components/ui/button";

interface ResultStepProps {
  reportTitle: string;
  reportId: string | null;
  onComplete: () => void;
}

export function ResultStep({ reportTitle, reportId, onComplete }: ResultStepProps) {
  return (
    <div className="flex flex-col items-center justify-center h-full space-y-6 py-12">
      <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center">
        <CheckCircle className="w-10 h-10 text-primary" />
      </div>
      
      <div className="text-center space-y-2">
        <h2 className="text-2xl font-bold text-foreground">Laporan Selesai!</h2>
        <p className="text-muted-foreground max-w-md mx-auto">
          Laporan <strong className="text-foreground">{reportTitle || "Tanpa Judul"}</strong> telah berhasil dibuat.
          Anda dapat membuka hasil analisis, dokumentasi tautan, dan menyimpannya sebagai PDF dari daftar laporan.
        </p>
        {reportId ? (
          <p className="font-mono text-xs text-muted-foreground">
            ID: {reportId}
          </p>
        ) : null}
      </div>

      <div className="pt-8">
        <Button onClick={onComplete} className="px-8">
          Selesai
        </Button>
      </div>
    </div>
  );
}
