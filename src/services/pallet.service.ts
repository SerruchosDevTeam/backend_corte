import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { maxNivelesTorre, zonaValida } from './camara-reglas.service';
import { envasesActivos, getParametros, resolverEnvase } from './config.service';
import { hoyEnChile, type CrearPalletInput } from '../schemas/pallet.schema';

/** Días de calendario que faltan para vencer, contando desde hoy en Chile. */
export function diasParaVencer(fechaVencimiento: Date, hoy = hoyEnChile()) {
  const [y, m, d] = hoy.split('-').map(Number);
  return Math.round((fechaVencimiento.getTime() - Date.UTC(y, m - 1, d)) / 86400000);
}

/** Alerta Vencimiento (RN-008) con los umbrales de Configuración. */
export function calcularEstadoVencimiento(dias: number, umbrales: { vencimientoCriticoDias: number; vencimientoPreventivoDias: number }): 'Crítico' | 'Preventivo' | 'Óptimo' {
  if (dias <= umbrales.vencimientoCriticoDias) return 'Crítico';
  if (dias <= umbrales.vencimientoPreventivoDias) return 'Preventivo';
  return 'Óptimo';
}

export async function listIngresos() {
  const umbrales = await getParametros();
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
      // Alerta Vencimiento con la fecha guardada y los umbrales vigentes
      fifo: calcularEstadoVencimiento(diasParaVencer(p.fechaVencimiento), umbrales),
      posicion: posicionData ? `${posicionData.fila}${posicionData.columna}` : 'P-END'
    };
  });

  return ingresosFormateados;
}

/**
 * Registra un ingreso en la cámara con los datos ya validados por `crearPalletSchema`.
 * Reglas: lote reutilizable del mismo estilo (DPO-006), primer nivel libre de la torre
 * con zona y apilado válidos (DPO-014, H-18), movimiento con autor (H-05) y nota (H-01).
 */
export async function createPallet(
  { cantidadCajas: cantidad, codigoLoteNuevo: codigoLote, fechaProducida, estilo, envase, posicion, nota }: CrearPalletInput,
  actorId: number,
  client = prisma,
) {
  const { row, col, nivel: nivelSolicitado } = posicion;
  const [y, m, d] = fechaProducida.split('-').map(Number);
  const fechaIngresada = new Date(Date.UTC(y, m - 1, d));
  const notaTexto = nota ?? '';
  const normalizar = (valor: string) => valor.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const nombreEstilo = normalizar(estilo);

  return client.$transaction(async (tx) => {
    const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
    if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);

    const cervezaEncontrada = (await tx.tipoCerveza.findMany({ where: { activo: true } })).find(c => normalizar(c.nombreCerveza) === nombreEstilo);
    const envaseEncontrado = resolverEnvase(await envasesActivos(tx), envase);
    if (!cervezaEncontrada || !envaseEncontrado) throw new ServiceError('Estilo o tipo de envase no encontrado', 400);
    // La cantidad máxima depende del envase y se configura (DPO-009).
    if (cantidad > envaseEncontrado.cantidadMaxima) {
      throw new ServiceError(`La cantidad máxima por pallet de ${envaseEncontrado.nombreEnvase} es ${envaseEncontrado.cantidadMaxima}.`, 400);
    }
    const { maxNivelesTorre: maxConfigurado } = await getParametros(tx);
    const lata = mapEnvaseToFrontend(envaseEncontrado.nombreEnvase) === 'Lata';

    // Un lote puede tener varios pallets (DPO-006): si existe se reutiliza, con su fecha de envasado.
    const loteExistente = await tx.lote.findUnique({ where: { codigoLote }, include: { tipoCerveza: true } });
    if (loteExistente && loteExistente.idCerveza !== cervezaEncontrada.idCerveza) {
      throw new ServiceError(`El lote ${codigoLote} ya existe con el estilo ${loteExistente.tipoCerveza.nombreCerveza}. Use otro código de lote.`, 409);
    }
    const fechaEnvasado = loteExistente?.fechaProducida ?? fechaIngresada;
    const fechaVencimiento = new Date(fechaEnvasado);
    fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cervezaEncontrada.vidaUtil);

    // El pallet va al primer nivel libre de la torre, respetando zona y apilado.
    if (!zonaValida(row, col, lata)) throw new ServiceError('El envase no corresponde a esa zona.', 400);
    const bodega = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' }, select: { idBodega: true } });
    const posiciones = bodega ? await tx.posicion.findMany({ where: { idBodega: bodega.idBodega, fila: 'ABCD'[row], columna: String(col + 1) } }) : [];
    if (!posiciones.length) throw new ServiceError('La posición seleccionada no existe', 400);
    // Solo cuentan los pallets que siguen en la cámara, igual que la grilla.
    const torre = await tx.palletPosicion.findMany({
      where: { idPosicion: { in: posiciones.map(p => p.idPosicion) }, pallet: { estado: 'EN_CAMARA' } },
      include: { pallet: { include: { tipoEnvase: true } } },
    });
    const hayLata = torre.some(t => mapEnvaseToFrontend(t.pallet.tipoEnvase.nombreEnvase) === 'Lata');
    const nivel = torre.length + 1;
    if (nivel > Math.min(posiciones.length, maxNivelesTorre(row, col, maxConfigurado)) || ((lata || hayLata) && torre.length > 0)) {
      throw new ServiceError('La posición está llena o no permite ese apilado. Elija otra ubicación.', 409);
    }
    if (nivelSolicitado !== undefined && nivelSolicitado !== nivel) {
      throw new ServiceError(`La torre cambió: el primer nivel libre ahora es el ${nivel}. Revise la ubicación y vuelva a confirmar.`, 409);
    }
    const posicionDestino = posiciones.find(p => p.nivel === nivel);
    if (!posicionDestino) throw new ServiceError('El nivel de destino no está configurado en la cámara.', 400);

    const ahora = new Date();
    const pallet = await tx.pallet.create({
      data: {
        cantidadProductos: cantidad,
        fechaVencimiento,
        fechaCreacion: ahora,
        fechaIngreso: ahora,
        estado: 'EN_CAMARA',
        tipoEnvase: { connect: { idEnvase: envaseEncontrado.idEnvase } },
        lote: loteExistente
          ? { connect: { idLote: loteExistente.idLote } }
          : { create: { codigoLote, fechaProducida: fechaEnvasado, tipoCerveza: { connect: { idCerveza: cervezaEncontrada.idCerveza } } } },
      },
    });
    await tx.palletPosicion.create({ data: { idPallet: pallet.idPallet, idPosicion: posicionDestino.idPosicion, cantidad, fechaIngreso: ahora } });
    await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: pallet.idPallet, idPosicionDestino: posicionDestino.idPosicion, fechaMovimiento: ahora, cantidad } });
    if (notaTexto) await tx.notaCalidad.create({ data: { idPallet: pallet.idPallet, idUsuario: actorId, fecha: ahora, contenido: notaTexto } });

    return { ...pallet, posicion: { row, col, nivel } };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}
