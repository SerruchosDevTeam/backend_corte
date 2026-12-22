import { Prisma } from '@prisma/client';

/** Cliente que puede escribir en la tabla auditoria (sirve dentro de un $transaction). */
type AuditWriter = Pick<Prisma.TransactionClient, 'auditoria'>;

export interface EntradaAuditoria {
  idUsuario: number;
  /** Acción realizada, p. ej. 'LOGIN', 'EDITAR', 'DESPACHO', 'REORGANIZAR'. */
  accion: string;
  /** Entidad afectada, p. ej. 'pallet', 'usuario', 'configuracion', 'sesion'. */
  entidad: string;
  idEntidad?: number;
  /** Valor anterior (CA-02). */
  antes?: unknown;
  /** Valor nuevo (CA-02). */
  despues?: unknown;
  /** Contexto adicional (lote, estilo, etc.). */
  detalleExtra?: Record<string, unknown>;
  motivo?: string;
  /** Marca temporal compartida con el movimiento de la misma transacción. */
  fechaHora?: Date;
}

/**
 * HU-19 (CA-01 a CA-03): registra una acción en la bitácora, solo por inserción.
 * Guarda usuario, fecha/hora, acción, entidad e id, y en `detalle` un JSON con
 * los valores anterior/nuevo y cualquier contexto extra.
 */
export async function registrarAuditoria(db: AuditWriter, entrada: EntradaAuditoria): Promise<void> {
  const detalle: Record<string, unknown> = { ...(entrada.detalleExtra ?? {}) };
  if (entrada.antes !== undefined) detalle.antes = entrada.antes;
  if (entrada.despues !== undefined) detalle.despues = entrada.despues;

  await db.auditoria.create({
    data: {
      idUsuario: entrada.idUsuario,
      accion: entrada.accion,
      entidad: entrada.entidad,
      idEntidad: entrada.idEntidad ?? null,
      detalle: Object.keys(detalle).length ? JSON.stringify(detalle) : null,
      motivo: entrada.motivo ?? null,
      fechaHora: entrada.fechaHora ?? new Date(),
    },
  });
}