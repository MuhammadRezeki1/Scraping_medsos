import { StreamableFile, type CallHandler, type ExecutionContext } from "@nestjs/common";
import { lastValueFrom, of } from "rxjs";
import { SerializeInterceptor } from "./serialize.interceptor";

describe("SerializeInterceptor", () => {
  it("preserves binary stream responses", async () => {
    const stream = new StreamableFile(Buffer.from("image-body"));
    const next = { handle: () => of(stream) } as CallHandler;

    const result = await lastValueFrom(
      new SerializeInterceptor().intercept({} as ExecutionContext, next),
    );

    expect(result).toBe(stream);
  });

  it("still serializes nested bigint values", async () => {
    const next = { handle: () => of({ metrics: { views: 42n } }) } as CallHandler;

    const result = await lastValueFrom(
      new SerializeInterceptor().intercept({} as ExecutionContext, next),
    );

    expect(result).toEqual({ metrics: { views: "42" } });
  });
});
