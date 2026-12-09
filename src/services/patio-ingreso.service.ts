import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { patioIngresoSchema } from '../schemas/patio-ingreso.schema';

export async function createPatioIngreso(actorId: number, raw: unknown, db: PrismaClient = prisma) {
  const parsed = patioIngresoSchema.safeParse(raw);
  if (!parsed.success) {
    const detalles = parsed.error.issues.map(issue => `${issue.path.join('.') || 'solicitud'}: ${issue.message}`).join(' · ');
    throw new ServiceError(`Datos de ingreso inválidos: ${detalles}`, 400);
  }
  const input = parsed.data;

  const [cerveza, envase, patio] = await Promise.all([
    db.tipoCerveza.findFirst({ where: { idCerveza: input.idCerveza, activo: true } }),
    db.tipoEnvase.findFirst({ where: { idEnvase: input.idEnvase, activo: true } }),
    db.bodega.findFirst({ where: { tipo: 'PATIO' } }),
  ]);
  if (!cerveza || !envase) throw new ServiceError('La cerveza o el envase ya no está disponible.', 400);
  if (input.cantidad > envase.cantidadMaxima) {
    throw new ServiceError(`Datos de ingreso inválidos: cantidad: debe estar entre 1 y ${envase.cantidadMaxima} para ${envase.nombreEnvase}.`, 400);
  }
  if (!patio) throw new ServiceError('El Patio no está configurado en la base de datos.', 409);

  const fechaEnvasado = new Date(input.fechaEnvasado);
  const fechaIngreso = new Date();
  try {
    return await db.$transaction(async tx => {
      const lote = await tx.lote.upsert({
        where: { codigoLote: input.codigoLote },
        update: {},
        create: { codigoLote: input.codigoLote, idCerveza: cerveza.idCerveza, fechaProducida: fechaEnvasado },
      });
      if (lote.idCerveza !== cerveza.idCerveza) {
        throw new ServiceError('Ese ID de lote ya existe con otro tipo de cerveza. Selecciona la cerveza del lote existente.', 409);
      }
      const vencimiento = new Date(lote.fechaProducida);
      vencimiento.setUTCDate(vencimiento.getUTCDate() + cerveza.vidaUtil);
      // Patio no usa posiciones físicas por pallet; una posición lógica compartida
      // mantiene las filas visibles en el inventario existente.
      const posicion = await tx.posicion.upsert({
        where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
        create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 },
        update: {},
      });
      // Cada ID devuelto pertenece a este ingreso, incluso si el lote ya tenía pallets.
      const pallets = [];
      for (let index = 0; index < input.numeroPallets; index++) {
        pallets.push(await tx.pallet.create({ data: {
          idLote: lote.idLote,
          idEnvase: envase.idEnvase,
          cantidadProductos: input.cantidad,
          fechaCreacion: fechaIngreso,
          fechaIngreso,
          fechaVencimiento: vencimiento,
          estado: 'PATIO',
        }, select: { idPallet: true } }));
      }
      await tx.palletPosicion.createMany({ data: pallets.map(pallet => ({
        idPallet: pallet.idPallet, idPosicion: posicion.idPosicion,
        cantidad: input.cantidad, fechaIngreso,
      })) });
      await tx.auditoria.createMany({ data: pallets.map(pallet => ({
        idUsuario: actorId, idEntidad: pallet.idPallet, entidad: 'pallet', accion: 'INGRESO_PATIO', fechaHora: fechaIngreso,
        detalle: JSON.stringify({ lote: lote.codigoLote, estilo: cerveza.nombreCerveza, envase: envase.nombreEnvase, cantidad: input.cantidad }),
      })) });
      if (input.notaCalidad) await tx.notaCalidad.createMany({ data: pallets.map(pallet => ({
        idPallet: pallet.idPallet, idUsuario: actorId, fecha: fechaIngreso, contenido: input.notaCalidad,
      })) });

      return { rows: pallets.map(pallet => ({
        id: pallet.idPallet, lote: lote.codigoLote, cerveza: cerveza.nombreCerveza,
        envase: envase.nombreEnvase, envaseActivo: true, cantidad: input.cantidad,
        estado: 'PATIO', bodega: patio.nombre, posicion: 'P1 · Nivel 1',
        fechaIngreso: fechaIngreso.toISOString(), fechaEnvasado: lote.fechaProducida.toISOString(),
        vencimiento: vencimiento.toISOString(),
      })) };
    }, { timeout: 60000 });
  } catch (error) {
    if (prismaErrorCode(error) === 'P2002') throw new ServiceError('El lote cambió durante el registro. Revisa los datos y vuelve a intentarlo.', 409);
    throw error;
  }
}
