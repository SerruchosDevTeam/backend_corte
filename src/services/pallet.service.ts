import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError, prismaErrorCode } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { maxNivelesTorre, zonaValida } from '../lib/camara-reglas';

export interface CreatePalletInput {
  cantidadCajas: number | string;
  codigoLoteNuevo: string;
  fechaProducida: string;
  estilo: string;
  envase: string;
  posicion: { row: number | string; col: number | string; nivel?: number | string };
  nota?: string;
}

/** Código de lote AA-NNN: año de producción y número de cocción (DPO-007). */
export const FORMATO_LOTE = /^\d{2}-\d{3}$/;

/** Fecha de hoy en Chile como YYYY-MM-DD, para comparar fechas sin hora. */
const hoyEnChile = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());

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

export async function createPallet(
  { cantidadCajas, codigoLoteNuevo, fechaProducida, estilo, envase, posicion, nota }: CreatePalletInput,
  actorId: number,
  client = prisma,
) {
  const cantidad = Number(cantidadCajas);
  const formatoNumerico = typeof cantidadCajas === 'number' || typeof cantidadCajas === 'string' && /^\d+$/.test(cantidadCajas);
  if (!formatoNumerico || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > 60) throw new ServiceError('La cantidad debe ser un entero entre 1 y 60.', 400);

  const codigoLote = String(codigoLoteNuevo ?? '').trim();
  if (!FORMATO_LOTE.test(codigoLote)) throw new ServiceError('El código de lote debe tener el formato AA-NNN (por ejemplo, 26-001).', 400);

  // Solo importa el día: se guarda como fecha sin hora y no puede ser futura.
  const fecha = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(fechaProducida ?? ''));
  const fechaTexto = fecha ? `${fecha[1]}-${fecha[2]}-${fecha[3]}` : '';
  const fechaIngresada = fecha ? new Date(Date.UTC(Number(fecha[1]), Number(fecha[2]) - 1, Number(fecha[3]))) : null;
  if (!fechaIngresada || fechaIngresada.toISOString().slice(0, 10) !== fechaTexto) throw new ServiceError('Ingrese una fecha de envasado válida.', 400);
  if (fechaTexto > hoyEnChile()) throw new ServiceError('La fecha de envasado no puede ser futura.', 400);

  const notaTexto = typeof nota === 'string' ? nota.trim() : '';
  if (notaTexto.length > 2000) throw new ServiceError('La nota de calidad admite hasta 2000 caracteres.', 400);

  const row = Number(posicion?.row);
  const col = Number(posicion?.col);
  const nivelSolicitado = posicion?.nivel === undefined ? undefined : Number(posicion.nivel);
  if (![row, col].every(Number.isInteger) || row < 0 || row > 3 || col < 0 || col > 5) throw new ServiceError('La posición seleccionada no existe', 400);

  const normalizar = (valor: string) => valor.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const nombreEstilo = normalizar(String(estilo));
  const nombreEnvase = normalizar(String(envase));

  try {
    return await client.$transaction(async (tx) => {
      const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
      if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);

      const cervezaEncontrada = (await tx.tipoCerveza.findMany({ where: { activo: true } })).find(c => normalizar(c.nombreCerveza) === nombreEstilo);
      const envaseEncontrado = (await tx.tipoEnvase.findMany({ where: { activo: true } })).find(e => {
        const nombre = normalizar(e.nombreEnvase);
        return nombreEnvase === 'lata' ? nombre.includes('lata') : nombre.includes('barril');
      });
      if (!cervezaEncontrada || !envaseEncontrado) throw new ServiceError('Estilo o tipo de envase no encontrado', 400);
      const lata = mapEnvaseToFrontend(envaseEncontrado.nombreEnvase) === 'Lata';

      // Un lote puede tener varios pallets (DPO-006): si existe se reutiliza, con su fecha de envasado.
      const loteExistente = await tx.lote.findUnique({ where: { codigoLote }, include: { tipoCerveza: true } });
      if (loteExistente && loteExistente.idCerveza !== cervezaEncontrada.idCerveza) {
        throw new ServiceError(`El lote ${codigoLote} ya existe con el estilo ${loteExistente.tipoCerveza.nombreCerveza}. Use otro código de lote.`, 409);
      }
      const fechaEnvasado = loteExistente?.fechaProducida ?? fechaIngresada;
      const fechaVencimiento = new Date(fechaEnvasado);
      fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cervezaEncontrada.vidaUtil);

      // El pallet va al primer nivel libre de la torre, respetando zona y apilado (DPO-014, H-18).
      if (!zonaValida(row, col, lata)) throw new ServiceError('El envase no corresponde a esa zona.', 400);
      const bodega = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' }, select: { idBodega: true } });
      const fila = 'ABCD'[row];
      const columna = String(col + 1);
      const posiciones = bodega ? await tx.posicion.findMany({ where: { idBodega: bodega.idBodega, fila, columna } }) : [];
      if (!posiciones.length) throw new ServiceError('La posición seleccionada no existe', 400);
      // Solo cuentan los pallets que siguen en la cámara, igual que la grilla.
      const torre = await tx.palletPosicion.findMany({
        where: { idPosicion: { in: posiciones.map(p => p.idPosicion) }, pallet: { estado: 'EN_CAMARA' } },
        include: { pallet: { include: { tipoEnvase: true } } },
      });
      const hayLata = torre.some(t => mapEnvaseToFrontend(t.pallet.tipoEnvase.nombreEnvase) === 'Lata');
      const nivel = torre.length + 1;
      if (nivel > Math.min(posiciones.length, maxNivelesTorre(row, col)) || ((lata || hayLata) && torre.length > 0)) {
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
      // Movimiento de ingreso con su autor (H-05) y nota opcional (H-01).
      await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: pallet.idPallet, idPosicionDestino: posicionDestino.idPosicion, fechaMovimiento: ahora, cantidad } });
      if (notaTexto) await tx.notaCalidad.create({ data: { idPallet: pallet.idPallet, idUsuario: actorId, fecha: ahora, contenido: notaTexto } });

      return { ...pallet, posicion: { row, col, nivel } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
  } catch (error) {
    // Dos ingresos simultáneos en la misma torre o con el mismo lote nuevo.
    if (prismaErrorCode(error) === 'P2034' || prismaErrorCode(error) === 'P2002') {
      throw new ServiceError('Otro usuario registró un ingreso al mismo tiempo. Revise la ubicación y vuelva a confirmar.', 409);
    }
    throw error;
  }
}
