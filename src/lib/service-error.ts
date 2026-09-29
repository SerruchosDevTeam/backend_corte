import { Prisma } from '@prisma/client';

/** Error esperado de negocio; el controlador lo traduce a una respuesta HTTP. */
export class ServiceError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function prismaErrorCode(error: unknown): string | undefined {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
}
