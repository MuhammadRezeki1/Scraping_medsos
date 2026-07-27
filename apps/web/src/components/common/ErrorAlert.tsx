import { AlertCircle, RefreshCw } from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";

interface ErrorAlertProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

export function ErrorAlert({
  title = "Failed to load data",
  message = "An unexpected error occurred while communicating with the SIOS backend servers.",
  onRetry,
}: ErrorAlertProps) {
  return (
    <Alert variant="destructive" className="my-4">
      <AlertCircle className="h-4 w-4" />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <AlertTitle className="font-semibold">{title}</AlertTitle>
          <AlertDescription className="text-muted-foreground mt-1">
            {message}
          </AlertDescription>
        </div>
        {onRetry && (
          <Button
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="shrink-0 gap-2 self-start sm:self-center"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        )}
      </div>
    </Alert>
  );
}
