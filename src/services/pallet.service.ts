import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { Prisma } from '@prisma/client';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { validarDestino } from './pallet-operations.service';

export interface CreatePalletInput {
  cantidadCajas: number | string;
  codigoLoteNuevo: string;
  fechaProducida: string;
  estilo: string;
  envase: string;
  posicion: { row: number | string; col: number | string; nivel?: number | string };
  notaCalidad?: string;
}

function calcularEstadoFifo(fechaVencimiento: Date): 'Crítico' | 'Preventivo' | 'Óptimo' {
  const hoy = new Date();
  const diasParaVencer = Math.ceil((fechaVencimiento.getTime() - hoy.getTime()) / (1000 * 3600 * 24));

  if (diasParaVencer <= 7) return 'Crítico'; // Menos de una semana
  if (diasParaVencer <= 14) return 'Preventivo'; // Menos de dos semanas
  return 'Óptimo';
}

export async function listIngresos() {
  // Consultamos pallets activos, incluyendo datos de lote, cerveza y posición
  const palletsBd = await prisma.pallet.findMany({
    where: { estado: 'EN_CAMARA' }, // Solo los que están stock
    include: {
      lote: {
        include: {
          tipoCerveza: true // Para obtener el nombre del estilo
        }
      },
      posicionActual: {
        include: {
          posicion: true // Para obtener el nombre físico (ej: A1)
        }
      }
    },
    orderBy: { fechaIngreso: 'desc' } // Orden predeterminado: más nuevos primero
  });

  // Mapeamos el formato de Prisma al formato exacto que espera el Frontend
  const ingresosFormateados = palletsBd.map(p => {
    const posicionData = p.posicionActual?.posicion;

    return {
      id: p.idPallet,
      lote: p.lote?.codigoLote ?? 'S/L',
      estilo: p.lote?.tipoCerveza?.nombreCerveza ?? 'Desconocido',
      fechaIngreso: p.fechaIngreso.toISOString().split('T')[0], // Solo YYYY-MM-DD
      cajas: p.cantidadProductos,
      // Calculamos FIFO dinámicamente basado en la fecha de vencimiento de la BD
      fifo: calcularEstadoFifo(p.fechaVencimiento),
      posicion: posicionData ? `${posicionData.fila}${posicionData.columna}` : 'P-END'
    };
  });

  return ingresosFormateados;
}

export async function createPallet({ cantidadCajas, codigoLoteNuevo, fechaProducida, estilo, envase, posicion, notaCalidad }: CreatePalletInput, actorId?: number, db: PrismaClient = prisma) {
  const cantidad = Number(cantidadCajas);
  const formatoNumerico = typeof cantidadCajas === 'number' || typeof cantidadCajas === 'string' && /^\d+$/.test(cantidadCajas);
  if (!formatoNumerico || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > 60) throw new ServiceError('La cantidad debe ser un entero entre 1 y 60.', 400);
  if (!actorId) throw new ServiceError('Inicie sesión para registrar un ingreso.', 401);
  const row = Number(posicion?.row), col = Number(posicion?.col), nivel = Number(posicion?.nivel ?? 1);
  const fechaProducidaDate = new Date(fechaProducida);
  if (![row, col, nivel].every(Number.isInteger) || !Number.isFinite(fechaProducidaDate.getTime()) || typeof codigoLoteNuevo !== 'string' || !codigoLoteNuevo.trim() || codigoLoteNuevo.length > 50 || (notaCalidad !== undefined && (typeof notaCalidad !== 'string' || notaCalidad.length > 2000))) {
    throw new ServiceError('Revise el lote, la fecha, la posición y la nota del ingreso.', 400);
  }
  const normalizar = (valor: string) => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nombreEstilo = normalizar(String(estilo));
  const nombreEnvase = normalizar(String(envase));
  if (nombreEnvase !== 'lata' && nombreEnvase !== 'barril') throw new ServiceError('Tipo de envase inválido.', 400);

  const [cerveza, envases] = await Promise.all([
    db.tipoCerveza.findMany({ where: { activo: true }, select: { idCerveza: true, nombreCerveza: true, vidaUtil: true } }),
    db.tipoEnvase.findMany({ where: { activo: true }, select: { idEnvase: true, nombreEnvase: true } }),
  ]);
  const cervezaEncontrada = cerveza.find(c => normalizar(c.nombreCerveza) === nombreEstilo);
  const envaseEncontrado = envases.find(e => {
    const nombre = normalizar(e.nombreEnvase);
    return nombreEnvase === 'lata'
      ? nombre.includes('lata')
      : nombre.includes('barril');
  });

  if (!cervezaEncontrada || !envaseEncontrado) {
    throw new ServiceError('Estilo o tipo de envase no encontrado', 400);
  }

  const fila = ['A', 'B', 'C', 'D'][row];
  if (!fila || col < 0 || col > 5 || nivel < 1 || nivel > 4) throw new ServiceError('La posición no es válida.', 400);
  const columna = String(col + 1);
  if (nombreEnvase === 'lata' && nivel !== 1) {
    throw new ServiceError('Las latas solo pueden ocupar el primer nivel.', 400);
  }
  const codigoLote = codigoLoteNuevo.trim();

  const nuevoPallet = await db.$transaction(async (tx) => {
    const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
    if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
    const bodega = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' }, select: { idBodega: true } });
    if (!bodega) throw new ServiceError('Cámara principal no encontrada.', 404);
    const celda = { idBodega: bodega.idBodega, fila, columna };
    const posiciones = await tx.posicion.findMany({ where: celda });
    const ocupados = await tx.palletPosicion.findMany({
      where: { posicion: celda }, include: { posicion: true, pallet: { include: { tipoEnvase: true } } }, orderBy: { posicion: { nivel: 'asc' } },
    });
    validarDestino(nombreEnvase === 'lata', { row, col, nivel }, ocupados.map(p => ({ lata: mapEnvaseToFrontend(p.pallet.tipoEnvase.nombreEnvase) === 'Lata', nivel: p.posicion.nivel })), posiciones.length);
    const porNivel = new Map(posiciones.map(p => [p.nivel, p.idPosicion]));
    const idPosicion = porNivel.get(nivel);
    if (idPosicion === undefined) throw new ServiceError('La posición seleccionada no existe.', 400);
    // Un lote existente conserva su cerveza y fecha de envasado; el envase puede cambiar por pallet.
    const lote = await tx.lote.upsert({
      where: { codigoLote },
      update: {},
      create: { codigoLote, fechaProducida: fechaProducidaDate, idCerveza: cervezaEncontrada.idCerveza },
    });
    if (lote.idCerveza !== cervezaEncontrada.idCerveza) {
      throw new ServiceError('Ese ID de lote ya existe con otro tipo de cerveza. Selecciona la cerveza del lote existente.', 409);
    }
    const fechaVencimiento = new Date(lote.fechaProducida);
    fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cervezaEncontrada.vidaUtil);
    const ahora = new Date();
    const movimientos: Prisma.MovimientoCreateManyInput[] = [];
    for (const ocupado of ocupados.slice().reverse()) {
      if (ocupado.posicion.nivel < nivel) continue;
      const destino = porNivel.get(ocupado.posicion.nivel + 1);
      if (destino === undefined) throw new ServiceError('No hay espacio para desplazar la torre.', 409);
      await tx.palletPosicion.update({ where: { idPallet: ocupado.idPallet }, data: { idPosicion: destino } });
      movimientos.push({ idUsuario: actorId, idPallet: ocupado.idPallet, idPosicionOrigen: ocupado.idPosicion, idPosicionDestino: destino, fechaMovimiento: ahora, cantidad: ocupado.cantidad });
    }
    const pallet = await tx.pallet.create({
      data: {
        cantidadProductos: cantidad,
        fechaVencimiento,
        fechaCreacion: ahora,
        fechaIngreso: ahora,
        estado: 'EN_CAMARA',
        tipoEnvase: { connect: { idEnvase: envaseEncontrado.idEnvase } },
        lote: { connect: { idLote: lote.idLote } },
      },
    });

    await tx.palletPosicion.create({
      data: {
        idPallet: pallet.idPallet,
        idPosicion,
        cantidad,
        fechaIngreso: ahora,
      },
    });
    if (notaCalidad?.trim()) await tx.notaCalidad.create({ data: { idPallet: pallet.idPallet, idUsuario: actorId, fecha: ahora, contenido: notaCalidad.trim() } });
    movimientos.push({ idUsuario: actorId, idPallet: pallet.idPallet, idPosicionDestino: idPosicion, fechaMovimiento: ahora, cantidad });
    await tx.movimiento.createMany({ data: movimientos });

    return pallet;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  return nuevoPallet;

}
