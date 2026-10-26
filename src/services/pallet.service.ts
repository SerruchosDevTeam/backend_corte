import type { PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';

export interface CreatePalletInput {
  cantidadCajas: number | string;
  codigoLoteNuevo: string;
  fechaProducida: string;
  estilo: string;
  envase: string;
  posicion: { row: number | string; col: number | string; nivel?: number | string };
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

export async function createPallet({ cantidadCajas, codigoLoteNuevo, fechaProducida, estilo, envase, posicion }: CreatePalletInput, db: PrismaClient = prisma) {
  const cantidad = Number(cantidadCajas);
  const formatoNumerico = typeof cantidadCajas === 'number' || typeof cantidadCajas === 'string' && /^\d+$/.test(cantidadCajas);
  if (!formatoNumerico || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > 60) throw new ServiceError('La cantidad debe ser un entero entre 1 y 60.', 400);
  const codigoLote = String(codigoLoteNuevo ?? '').trim();
  if (!codigoLote || codigoLote.length > 50) throw new ServiceError('El ID del lote debe tener entre 1 y 50 caracteres.', 400);
  const fechaProducidaDate = new Date(fechaProducida);
  if (Number.isNaN(fechaProducidaDate.getTime())) throw new ServiceError('La fecha de envasado no es válida.', 400);
  const normalizar = (valor: string) => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nombreEstilo = normalizar(String(estilo));
  const nombreEnvase = normalizar(String(envase));

  const cerveza = await db.tipoCerveza.findMany({ where: { activo: true } });
  const cervezaEncontrada = cerveza.find(c => normalizar(c.nombreCerveza) === nombreEstilo);
  const envases = await db.tipoEnvase.findMany({ where: { activo: true } });
  const envaseEncontrado = envases.find(e => {
    const nombre = normalizar(e.nombreEnvase);
    return nombreEnvase === 'lata'
      ? nombre.includes('lata')
      : nombre.includes('barril');
  });

  if (!cervezaEncontrada || !envaseEncontrado) {
    throw new ServiceError('Estilo o tipo de envase no encontrado', 400);
  }

  const fila = ['A', 'B', 'C', 'D'][Number(posicion.row)];
  const row = Number(posicion.row);
  const col = Number(posicion.col);
  const extraInferior = row === 3 && (col === 2 || (col === 1 && nombreEnvase === 'lata'));
  const esZonaValida = row >= 0 && row < 4 && (
    col === 3 ||
    extraInferior ||
    (row < 3 && nombreEnvase === 'lata' && col >= 0 && col <= 2) ||
    (row < 3 && nombreEnvase !== 'lata' && col >= 4 && col <= 5)
  );
  if (!fila || !esZonaValida) throw new ServiceError('El envase no corresponde a esa zona.', 400);
  const columna = String(col + 1);
  const nivel = Number(posicion.nivel ?? 1);
  if (nombreEnvase === 'lata' && nivel !== 1) {
    throw new ServiceError('Las latas solo pueden ocupar el primer nivel.', 400);
  }
  const bodegaPrincipal = await db.bodega.findFirst({
    where: { tipo: 'CAMARA_FRIO_1' },
    select: { idBodega: true },
  });

  const posicionEncontrada = bodegaPrincipal ? await db.posicion.findFirst({
    where: { idBodega: bodegaPrincipal.idBodega, fila, columna, nivel },
  }) : null;

  if (!posicionEncontrada) {
    throw new ServiceError('La posición seleccionada no existe', 400);
  }

  const nuevoPallet = await db.$transaction(async (tx) => {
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
    const fechaIngreso = new Date();
    const pallet = await tx.pallet.create({
      data: {
        idLote: lote.idLote,
        idEnvase: envaseEncontrado.idEnvase,
        cantidadProductos: cantidad,
        fechaVencimiento,
        fechaCreacion: fechaIngreso,
        fechaIngreso,
        estado: 'EN_CAMARA',
      },
    });

    await tx.palletPosicion.create({
      data: {
        idPallet: pallet.idPallet,
        idPosicion: posicionEncontrada.idPosicion,
        cantidad,
        fechaIngreso,
      },
    });

    return pallet;
  });

  return nuevoPallet;

}
