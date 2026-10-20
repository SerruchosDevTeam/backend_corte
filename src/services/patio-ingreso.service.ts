import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { patioIngresoSchema } from '../schemas/patio-ingreso.schema';

const normalizar = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export async function createPatioIngreso(actorId: number, raw: unknown, db: PrismaClient = prisma) {
  const parsed = patioIngresoSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError('Revisa los datos del lote, la cantidad y las fotos.', 400);
  const input = parsed.data;

  const [cerveza, envases, patio] = await Promise.all([
    db.tipoCerveza.findFirst({ where: { idCerveza: input.idCerveza, activo: true } }),
    db.tipoEnvase.findMany({ where: { activo: true } }),
    db.bodega.findFirst({ where: { tipo: 'PATIO' } }),
  ]);
  const envase = envases.find(item => normalizar(item.nombreEnvase).includes(normalizar(input.envase)));
  if (!cerveza || !envase) throw new ServiceError('La cerveza o el envase ya no está disponible.', 400);
  if (!patio) throw new ServiceError('El Patio no está configurado en la base de datos.', 409);

  const fechaEnvasado = new Date(input.fechaEnvasado);
  const fechaIngreso = new Date();
  const vencimiento = new Date(fechaEnvasado);
  vencimiento.setUTCDate(vencimiento.getUTCDate() + cerveza.vidaUtil);

  try {
    return await db.$transaction(async tx => {
      const lote = await tx.lote.create({ data: {
        codigoLote: input.codigoLote,
        idCerveza: cerveza.idCerveza,
        fechaProducida: fechaEnvasado,
        fotos: input.fotos.length ? JSON.stringify(input.fotos) : null,
      } });
      // Patio no usa posiciones físicas por pallet; una posición lógica compartida
      // mantiene las filas visibles en el inventario existente.
      const posicion = await tx.posicion.upsert({
        where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
        create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 },
        update: {},
      });
      await tx.pallet.createMany({ data: Array.from({ length: input.numeroPallets }, () => ({
        idLote: lote.idLote,
        idEnvase: envase.idEnvase,
        cantidadProductos: input.cantidad,
        fechaCreacion: fechaIngreso,
        fechaIngreso,
        fechaVencimiento: vencimiento,
        estado: 'PATIO' as const,
      })) });
      const pallets = await tx.pallet.findMany({ where: { idLote: lote.idLote }, select: { idPallet: true }, orderBy: { idPallet: 'asc' } });
      await tx.palletPosicion.createMany({ data: pallets.map(pallet => ({
        idPallet: pallet.idPallet, idPosicion: posicion.idPosicion,
        cantidad: input.cantidad, fechaIngreso,
      })) });
      if (input.notaCalidad) await tx.notaCalidad.createMany({ data: pallets.map(pallet => ({
        idPallet: pallet.idPallet, idUsuario: actorId, fecha: fechaIngreso, contenido: input.notaCalidad,
      })) });

      return { rows: pallets.map(pallet => ({
        id: pallet.idPallet, lote: lote.codigoLote, cerveza: cerveza.nombreCerveza,
        envase: envase.nombreEnvase, envaseActivo: true, cantidad: input.cantidad,
        estado: 'PATIO', bodega: patio.nombre, posicion: 'P1 · Nivel 1',
        fechaIngreso: fechaIngreso.toISOString(), fechaEnvasado: fechaEnvasado.toISOString(),
        vencimiento: vencimiento.toISOString(),
      })) };
    }, { timeout: 20000 });
  } catch (error) {
    if (prismaErrorCode(error) === 'P2002') throw new ServiceError('Ya existe un lote con ese ID.', 409);
    if (prismaErrorCode(error) === 'P2022') throw new ServiceError('La base de datos necesita sincronizarse para guardar fotos del lote.', 503);
    throw error;
  }
}
