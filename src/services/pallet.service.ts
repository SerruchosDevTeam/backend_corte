import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { maxNivelesTorre, zonaValida } from './camara-reglas.service';
import { envasesActivos, getParametros, resolverEnvase } from './config.service';
import { hoyEnChile, type CrearPalletInput, type UbicarPalletInput } from '../schemas/pallet.schema';

type Tx = Prisma.TransactionClient;
type Estado = 'Crítico' | 'Preventivo' | 'Óptimo';

/** Días de calendario que faltan para vencer, contando desde hoy en Chile. */
export function diasParaVencer(fechaVencimiento: Date, hoy = hoyEnChile()) {
  const [y, m, d] = hoy.split('-').map(Number);
  return Math.round((fechaVencimiento.getTime() - Date.UTC(y, m - 1, d)) / 86400000);
}

/** Alerta Vencimiento (RN-008) con los umbrales de Configuración. */
export function calcularEstadoVencimiento(dias: number, umbrales: { vencimientoCriticoDias: number; vencimientoPreventivoDias: number }): Estado {
  if (dias <= umbrales.vencimientoCriticoDias) return 'Crítico';
  if (dias <= umbrales.vencimientoPreventivoDias) return 'Preventivo';
  return 'Óptimo';
}

/** Horas que le quedan al pallet en el patio antes de superar su plazo fuera de frío (RN-007). */
export function horasRestantesFueraDeFrio(ingresoPatio: Date, horasMax: number, ahora = new Date()) {
  return horasMax - (ahora.getTime() - ingresoPatio.getTime()) / 3600000;
}

/** Alerta Fuera de frío (RN-008): Crítico con menos de 6 h, Preventivo con menos de 12 h (configurables). */
export function calcularEstadoFueraDeFrio(horas: number, umbrales: { fueraDeFrioCriticoHoras: number; fueraDeFrioPreventivoHoras: number }): Estado {
  if (horas < umbrales.fueraDeFrioCriticoHoras) return 'Crítico';
  if (horas < umbrales.fueraDeFrioPreventivoHoras) return 'Preventivo';
  return 'Óptimo';
}

export async function listIngresos() {
  const umbrales = await getParametros();
  // Pallets en el patio y en la cámara: los que siguen en la planta.
  const palletsBd = await prisma.pallet.findMany({
    where: { estado: { in: ['PATIO', 'EN_CAMARA'] } },
    include: {
      lote: { include: { tipoCerveza: true } },
      posicionActual: { include: { posicion: true } },
    },
    orderBy: { fechaIngreso: 'desc' }, // Orden predeterminado: más nuevos primero
  });

  return palletsBd.map(p => {
    const posicionData = p.posicionActual?.posicion;
    const enPatio = p.estado === 'PATIO';
    // En el patio rige Fuera de frío; en la cámara, Vencimiento (DPO-002).
    const fifo = enPatio && p.posicionActual
      ? calcularEstadoFueraDeFrio(horasRestantesFueraDeFrio(p.posicionActual.fechaIngreso, p.lote.tipoCerveza.horasMaxFueraACamara), umbrales)
      : calcularEstadoVencimiento(diasParaVencer(p.fechaVencimiento), umbrales);
    return {
      id: p.idPallet,
      lote: p.lote?.codigoLote ?? 'S/L',
      estilo: p.lote?.tipoCerveza?.nombreCerveza ?? 'Desconocido',
      fechaIngreso: p.fechaIngreso.toISOString().split('T')[0], // Solo YYYY-MM-DD
      cajas: p.cantidadProductos,
      fifo,
      posicion: enPatio ? 'Patio' : posicionData ? `${posicionData.fila}${posicionData.columna}` : 'P-END',
    };
  });
}

/** Posición única del patio: ahí esperan los pallets hasta entrar a la cámara (DPO-005). */
async function posicionPatio(tx: Tx) {
  const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' }, select: { idBodega: true } })
    ?? await tx.bodega.create({ data: { nombre: 'El Patio', tipo: 'PATIO', capacidad: 9999 }, select: { idBodega: true } });
  return tx.posicion.upsert({
    where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
    create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1, espacioFisico: 'Patio' },
    update: {},
  });
}

/**
 * Primer nivel libre de una torre de la cámara, con zona y apilado válidos (DPO-014, H-18)
 * y los niveles de Configuración. Si el cliente pidió otro nivel, la torre cambió: 409.
 */
async function destinoEnCamara(tx: Tx, { row, col, nivel: nivelSolicitado }: UbicarPalletInput['posicion'], lata: boolean) {
  if (!zonaValida(row, col, lata)) throw new ServiceError('El envase no corresponde a esa zona.', 400);
  const { maxNivelesTorre: maxConfigurado } = await getParametros(tx);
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
  return { posicionDestino, nivel };
}

async function actorActivo(tx: Tx, actorId: number) {
  const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
}

/**
 * Registra un ingreso con los datos ya validados por `crearPalletSchema`. Hay dos caminos:
 * - sin `posicion`, queda en el patio (RF-ING-01) y corre su plazo fuera de frío (RN-007);
 * - con `posicion`, entra directo a la cámara en el primer nivel libre de la torre (DPO-014).
 * Reglas comunes: lote reutilizable del mismo estilo (DPO-006), cantidad máxima del envase
 * (DPO-009), movimiento con autor (H-05) y nota (H-01).
 */
export async function createPallet(
  { cantidadCajas: cantidad, codigoLoteNuevo: codigoLote, fechaProducida, estilo, envase, nota, posicion }: CrearPalletInput,
  actorId: number,
  client = prisma,
) {
  const [y, m, d] = fechaProducida.split('-').map(Number);
  const fechaIngresada = new Date(Date.UTC(y, m - 1, d));
  const normalizar = (valor: string) => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nombreEstilo = normalizar(estilo);

  return client.$transaction(async (tx) => {
    await actorActivo(tx, actorId);

    const cervezaEncontrada = (await tx.tipoCerveza.findMany({ where: { activo: true } })).find(c => normalizar(c.nombreCerveza) === nombreEstilo);
    const envaseEncontrado = resolverEnvase(await envasesActivos(tx), envase);
    if (!cervezaEncontrada || !envaseEncontrado) throw new ServiceError('Estilo o tipo de envase no encontrado', 400);
    // La cantidad máxima depende del envase y se configura (DPO-009).
    if (cantidad > envaseEncontrado.cantidadMaxima) {
      throw new ServiceError(`La cantidad máxima por pallet de ${envaseEncontrado.nombreEnvase} es ${envaseEncontrado.cantidadMaxima}.`, 400);
    }

    // Un lote puede tener varios pallets (DPO-006): si existe se reutiliza, con su fecha de envasado.
    const loteExistente = await tx.lote.findUnique({ where: { codigoLote }, include: { tipoCerveza: true } });
    if (loteExistente && loteExistente.idCerveza !== cervezaEncontrada.idCerveza) {
      throw new ServiceError(`El lote ${codigoLote} ya existe con el estilo ${loteExistente.tipoCerveza.nombreCerveza}. Use otro código de lote.`, 409);
    }
    const fechaEnvasado = loteExistente?.fechaProducida ?? fechaIngresada;
    const fechaVencimiento = new Date(fechaEnvasado);
    fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cervezaEncontrada.vidaUtil);

    const lata = mapEnvaseToFrontend(envaseEncontrado.nombreEnvase) === 'Lata';
    const camara = posicion ? await destinoEnCamara(tx, posicion, lata) : null;
    const destino = camara ? camara.posicionDestino : await posicionPatio(tx);
    const ahora = new Date();
    const pallet = await tx.pallet.create({
      data: {
        cantidadProductos: cantidad,
        fechaVencimiento,
        fechaCreacion: ahora,
        fechaIngreso: ahora,
        estado: camara ? 'EN_CAMARA' : 'PATIO',
        tipoEnvase: { connect: { idEnvase: envaseEncontrado.idEnvase } },
        lote: loteExistente
          ? { connect: { idLote: loteExistente.idLote } }
          : { create: { codigoLote, fechaProducida: fechaEnvasado, tipoCerveza: { connect: { idCerveza: cervezaEncontrada.idCerveza } } } },
      },
    });
    // En el patio, la hora exacta de llegada inicia el plazo fuera de frío (DPO-001).
    await tx.palletPosicion.create({ data: { idPallet: pallet.idPallet, idPosicion: destino.idPosicion, cantidad, fechaIngreso: ahora } });
    await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: pallet.idPallet, idPosicionDestino: destino.idPosicion, fechaMovimiento: ahora, cantidad } });
    if (nota) await tx.notaCalidad.create({ data: { idPallet: pallet.idPallet, idUsuario: actorId, fecha: ahora, contenido: nota } });

    return camara
      ? { ...pallet, posicion: { row: posicion!.row, col: posicion!.col, nivel: camara.nivel } }
      : { ...pallet, ingresoPatio: ahora.toISOString() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

/**
 * Ubica en la cámara un pallet del patio (RF-ING-07): primer nivel libre de la torre, movimiento
 * con autor y, si superó su plazo fuera de frío, constancia permanente en `alerta` (RN-029).
 */
export async function ubicarPallet(idPallet: number, { posicion }: UbicarPalletInput, actorId: number, client = prisma) {
  return client.$transaction(async (tx) => {
    await actorActivo(tx, actorId);
    const pallet = await tx.pallet.findUnique({
      where: { idPallet },
      include: { tipoEnvase: true, posicionActual: true, lote: { include: { tipoCerveza: true } } },
    });
    if (!pallet) throw new ServiceError('El pallet ya no existe.', 404);
    if (pallet.estado !== 'PATIO' || !pallet.posicionActual) {
      throw new ServiceError('El pallet ya no está en el patio. Actualice la lista.', 409);
    }
    const lata = mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase) === 'Lata';
    const { posicionDestino, nivel } = await destinoEnCamara(tx, posicion, lata);

    const ahora = new Date();
    const horasMax = pallet.lote.tipoCerveza.horasMaxFueraACamara;
    const horasEnPatio = (ahora.getTime() - pallet.posicionActual.fechaIngreso.getTime()) / 3600000;
    await tx.pallet.update({ where: { idPallet }, data: { estado: 'EN_CAMARA' } });
    await tx.palletPosicion.update({ where: { idPallet }, data: { idPosicion: posicionDestino.idPosicion, fechaIngreso: ahora } });
    await tx.movimiento.create({ data: {
      idUsuario: actorId, idPallet, idPosicionOrigen: pallet.posicionActual.idPosicion,
      idPosicionDestino: posicionDestino.idPosicion, fechaMovimiento: ahora, cantidad: pallet.posicionActual.cantidad,
    } });
    const excedido = horasEnPatio > horasMax;
    if (excedido) {
      await tx.alerta.create({ data: {
        idPallet, tipoAlerta: 'FUERA_DE_FRIO', prioridad: 'ALTA', fechaCreacion: ahora,
        mensaje: `Estuvo ${horasEnPatio.toFixed(1)} h fuera de frío; el plazo de ${pallet.lote.tipoCerveza.nombreCerveza} es ${horasMax} h.`,
      } });
    }
    return { idPallet, estado: 'EN_CAMARA', posicion: { row: posicion.row, col: posicion.col, nivel }, excedioFueraDeFrio: excedido };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}
