import type { Prisma } from '@prisma/client';
import { ServiceError } from '../lib/service-error';

type NotaEditada = { idNota: number; idPallet: number; contenidoOriginal: string; contenido: string };

export async function editarNotasCalidad(
  db: Pick<Prisma.TransactionClient, 'notaCalidad' | 'auditoria'>, actorId: number,
  idsPallet: number[], notas: NotaEditada[],
) {
  const permitidos = new Set(idsPallet);
  const revisadas = new Set<number>();
  for (const nota of notas) {
    if (!permitidos.has(nota.idPallet) || revisadas.has(nota.idNota) || nota.contenido === nota.contenidoOriginal) {
      throw new ServiceError('La nota no corresponde al alcance de la edición o no cambió.', 400);
    }
    revisadas.add(nota.idNota);
    const actual = await db.notaCalidad.findUnique({ where: { idNota: nota.idNota }, select: { idPallet: true, contenido: true } });
    if (!actual || actual.idPallet !== nota.idPallet || actual.contenido !== nota.contenidoOriginal) {
      throw new ServiceError('Una nota cambió mientras la editabas. Cierra y vuelve a abrir la edición.', 409);
    }
    const actualizadas = await db.notaCalidad.updateMany({
      where: { idNota: nota.idNota, idPallet: nota.idPallet, contenido: nota.contenidoOriginal },
      data: { contenido: nota.contenido },
    });
    if (actualizadas.count !== 1) {
      throw new ServiceError('Una nota cambió mientras la editabas. Cierra y vuelve a abrir la edición.', 409);
    }
    await db.auditoria.create({ data: {
      idUsuario: actorId, idEntidad: nota.idNota, entidad: 'nota_calidad', accion: 'EDITAR',
      detalle: JSON.stringify({ idPallet: nota.idPallet, antes: nota.contenidoOriginal, despues: nota.contenido }),
      fechaHora: new Date(),
    } });
  }
}
