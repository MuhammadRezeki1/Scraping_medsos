import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from "@nestjs/common";
import type { Response } from "express";
import {
  EngineCapabilityError,
  EngineNotFoundError,
  EngineRequestError,
  EngineUnavailableError,
} from "../../domain/engine/engine.errors";

@Catch(EngineNotFoundError, EngineUnavailableError, EngineCapabilityError, EngineRequestError)
export class EngineExceptionFilter implements ExceptionFilter {
  catch(exception: Error, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status = this.status(exception);

    response.status(status).json({
      success: false,
      error: {
        code: exception.name.replace(/Error$/, "").toUpperCase(),
        message: exception.message,
      },
    });
  }

  private status(exception: Error): number {
    if (exception instanceof EngineNotFoundError) return HttpStatus.NOT_FOUND;
    if (exception instanceof EngineUnavailableError) {
      return HttpStatus.SERVICE_UNAVAILABLE;
    }
    if (exception instanceof EngineCapabilityError) {
      return HttpStatus.NOT_IMPLEMENTED;
    }
    if (exception instanceof EngineRequestError) {
      const upstreamStatus = exception.upstreamStatus;
      if (
        upstreamStatus &&
        upstreamStatus >= HttpStatus.BAD_REQUEST &&
        upstreamStatus < HttpStatus.INTERNAL_SERVER_ERROR
      ) {
        return upstreamStatus;
      }
      return HttpStatus.BAD_GATEWAY;
    }
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }
}
