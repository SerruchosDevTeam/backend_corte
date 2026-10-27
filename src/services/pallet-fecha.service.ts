import type { Prisma } from '@prisma/client';

const ACCION_FECHA = 'FECHA_ENVASADO';
type AuditReader = Pick<Prisma.TransactionClient, 'auditoria'>;

// Las correcciones individuales se guardan en la auditoría existente.
// Sin corrección, la fecha original del lote sigue siendo la fecha del pallet.
export async function fechasEnvasado(db: AuditReader, pallets: { idPallet: number; lote: { fechaProducida: Date } }[]) {
  const result = new Map(pallets.map(p => [p.idPallet, p.lote.fechaProducida.toISOString().slice(0, 10)]));
  if (!pallets.length) return result;
  const history = await db.auditoria.findMany({
    where: { entidad: 'pallet', accion: ACCION_FECHA, idEntidad: { in: pallets.map(p => p.idPallet) } },
    orderBy: { idLog: 'desc' }, select: { idEntidad: true, detalle: true },
  });
  const seen = new Set<number>();
  for (const entry of history) {
    if (entry.idEntidad === null || seen.has(entry.idEntidad) || !entry.detalle || !/^\d{4}-\d{2}-\d{2}$/.test(entry.detalle)) continue;
    result.set(entry.idEntidad, entry.detalle);
    seen.add(entry.idEntidad);
  }
  return result;
}

export async function guardarFechaEnvasado(db: AuditReader, actorId: number, palletId: number, fecha: string) {
  await db.auditoria.create({ data: {
    idUsuario: actorId, idEntidad: palletId, entidad: 'pallet', accion: ACCION_FECHA,
    detalle: fecha, fechaHora: new Date(),
  } });
}
