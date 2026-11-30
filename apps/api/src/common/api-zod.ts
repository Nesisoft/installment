import { applyDecorators } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { z } from 'zod';

/**
 * Attaches an OpenAPI request-body schema derived from a Zod schema.
 *
 * Request bodies are validated by Zod *inside* the domain services, so the
 * controllers type them as `unknown`. This decorator makes the live Swagger UI
 * (`/docs`) and the published `docs/api/openapi.json` document the exact shape a
 * client must send, without changing how validation works.
 *
 * Zod's own JSON Schema export, for OpenAPI 3.0: the input side (what a client
 * sends, before transforms, with defaulted fields optional), every schema
 * inlined (no `$ref`) so each operation renders standalone, and anything JSON
 * Schema cannot express (a refinement, a transform) left out rather than
 * failing the boot.
 */
export function ApiZodBody(schema: z.ZodType, description?: string) {
  const jsonSchema = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'input',
    reused: 'inline',
    unrepresentable: 'any',
  }) as SchemaObject;
  return applyDecorators(ApiBody({ schema: jsonSchema, description }));
}
