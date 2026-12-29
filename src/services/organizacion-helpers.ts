import crypto from 'crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { ServiceError } from '../lib/service-error';
import { mapEstiloToFrontend } from '../lib/mappers';
import {
  crearLayoutDefecto,
  esEspecial,
  normalizarEnvase,
  PATIO,
  type PalletMotor,
} from '../lib/organizacion-motor';
import type { EjecutarPasoOrganizacionInput } from '../schemas/organizacion.schema';

export type DbClient = PrismaClient | Prisma.TransactionClient;

export async function exigirActorActivo(db: DbClient, actorId: number): Promise<void> {
  const actor = await db.usuario.findUnique({
    where: { idUsuario: actorId },
    select: { estado: true },
  });
  if (!actor?.estado) {
    throw new ServiceError('Tu cuenta no está activa.', 403);
  }
}

export function calcularFirmaEstado(
  enCamara: Array<{ idPallet: number; fila: string; columna: string; nivel: number }>,
  enPatio: Array<{ idPallet: number }>,
): string {
  const camPart = [...enCamara]
    .sort((a, b) => a.idPallet - b.idPallet)
    .map(c => `${c.idPallet}:${c.fila}${c.columna}:${c.nivel}`)
    .join('|');
  const patPart = [...enPatio]
    .sort((a, b) => a.idPallet - b.idPallet)
    .map(p => `${p.idPallet}`)
    .join(',');
  return crypto.createHash('sha256').update(`C[${camPart}]P[${patPart}]`).digest('hex').slice(0, 32);
}

export async function cargarEstadoActual(db: DbClient) {
  const [camara, patioBodega] = await Promise.all([
    db.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } }),
    db.bodega.findFirst({ where: { tipo: 'PATIO' } }),
  ]);
  if (!camara) throw new ServiceError('No se encontró la cámara principal en la base de datos.', 404);

  const [posicionesCamara, palletPosicionesCamara, palletsPatio] = await Promise.all([
    db.posicion.findMany({
      where: { idBodega: camara.idBodega },
      select: { idPosicion: true, fila: true, columna: true, nivel: true },
    }),
    db.palletPosicion.findMany({
      where: { posicion: { idBodega: camara.idBodega }, pallet: { estado: 'EN_CAMARA' } },
      include: {
        posicion: true,
        pallet: { include: { lote: { include: { tipoCerveza: true } }, tipoEnvase: true } },
      },
    }),
    db.pallet.findMany({
      where: { estado: 'PATIO' },
      include: {
        posicionActual: { include: { posicion: true } },
        lote: { include: { tipoCerveza: true } },
        tipoEnvase: true,
      },
      orderBy: { idPallet: 'asc' },
    }),
  ]);

  const limitesDb: Record<string, number> = {};
  for (const pos of posicionesCamara) {
    const code = `${pos.fila}${pos.columna}`;
    limitesDb[code] = Math.max(limitesDb[code] ?? 0, pos.nivel);
  }

  const firmaEstado = calcularFirmaEstado(
    palletPosicionesCamara.map(pp => ({
      idPallet: pp.idPallet,
      fila: pp.posicion.fila,
      columna: pp.posicion.columna,
      nivel: pp.posicion.nivel,
    })),
    palletsPatio.map(p => ({ idPallet: p.idPallet })),
  );

  return { camara, patioBodega, posicionesCamara, palletPosicionesCamara, palletsPatio, limitesDb, firmaEstado };
}

export type EstadoActualDb = Awaited<ReturnType<typeof cargarEstadoActual>>;

export async function asegurarPosicionPatio(tx: Prisma.TransactionClient, idBodegaPatio: number) {
  return tx.posicion.upsert({
    where: { idBodega_fila_columna_nivel: { idBodega: idBodegaPatio, fila: 'P', columna: '1', nivel: 1 } },
    create: { idBodega: idBodegaPatio, fila: 'P', columna: '1', nivel: 1 },
    update: {},
  });
}

export function mapearPalletAMotor(
  pallet: EstadoActualDb['palletsPatio'][number] | EstadoActualDb['palletPosicionesCamara'][number]['pallet'],
  fechas: Map<number, string>,
  ahoraMs: number,
  enPatio: boolean,
  fechaRefPatio?: Date,
): PalletMotor {
  const refMs = (fechaRefPatio ?? pallet.fechaIngreso).getTime();
  const horasFuera = enPatio ? Math.max(0, Math.round(((ahoraMs - refMs) / 3_600_000) * 10) / 10) : 0;
  return {
    id: pallet.idPallet,
    lote: pallet.lote.codigoLote,
    estilo: mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza),
    envase: normalizarEnvase(pallet.tipoEnvase.nombreEnvase),
    envaseNombre: pallet.tipoEnvase.nombreEnvase,
    cantidad: pallet.cantidadProductos,
    envasado: fechas.get(pallet.idPallet) ?? pallet.lote.fechaProducida.toISOString().slice(0, 10),
    horasFuera,
    horasMaxFuera: pallet.lote.tipoCerveza.horasMaxFueraACamara,
  };
}

export async function validarOrigenPaso(
  tx: Prisma.TransactionClient,
  input: EjecutarPasoOrganizacionInput,
  pallet: {
    idPallet: number;
    estado: string;
    posicionActual: { idPosicion: number; posicion: { idBodega: number; fila: string; columna: string; nivel: number } } | null;
  },
  estadoActual: EstadoActualDb,
): Promise<{ idPosicionOrigen: number | null; nivelOrigen: number | null; enCamara: boolean }> {
  let idPosicionOrigen = pallet.posicionActual?.idPosicion ?? null;
  if (input.origen === PATIO) {
    if (pallet.estado !== 'PATIO') {
      throw new ServiceError(`El pallet #${pallet.idPallet} ya no está en el Patio. Recalcula el plan.`, 409);
    }
    if (!idPosicionOrigen && estadoActual.patioBodega) {
      idPosicionOrigen = (await asegurarPosicionPatio(tx, estadoActual.patioBodega.idBodega)).idPosicion;
    }
    return { idPosicionOrigen, nivelOrigen: null, enCamara: false };
  }

  const filaOrig = input.origen[0];
  const colOrig = input.origen.slice(1);
  if (
    pallet.estado !== 'EN_CAMARA' ||
    !pallet.posicionActual ||
    pallet.posicionActual.posicion.idBodega !== estadoActual.camara.idBodega ||
    pallet.posicionActual.posicion.fila !== filaOrig ||
    pallet.posicionActual.posicion.columna !== colOrig
  ) {
    throw new ServiceError(`El pallet #${pallet.idPallet} ya no está en ${input.origen}. Recalcula el plan.`, 409);
  }

  const nivelOrigen = pallet.posicionActual.posicion.nivel;
  const torreOrigen = estadoActual.palletPosicionesCamara.filter(
    pp => pp.posicion.fila === filaOrig && pp.posicion.columna === colOrig,
  );
  const maxNivelOrigen = Math.max(...torreOrigen.map(pp => pp.posicion.nivel));
  if (nivelOrigen < maxNivelOrigen) {
    throw new ServiceError(
      `El pallet #${pallet.idPallet} en ${input.origen} tiene otros pallets encima y no puede retirarse aún.`,
      409,
    );
  }
  return { idPosicionOrigen, nivelOrigen, enCamara: true };
}

export async function aplicarDestinoPaso(
  tx: Prisma.TransactionClient,
  input: Pick<EjecutarPasoOrganizacionInput, 'destino' | 'nivelDestino'>,
  pallet: { idPallet: number; cantidadProductos: number; tipoEnvase: { nombreEnvase: string } },
  estiloNombre: string,
  estadoActual: EstadoActualDb,
  now: Date,
  opciones: { esReverso?: boolean } = {},
): Promise<{ idPosicionDestino: number; nivelDestinoFinal: number | null }> {
  if (input.destino === PATIO) {
    const posPatio = await asegurarPosicionPatio(tx, estadoActual.patioBodega!.idBodega);
    await tx.pallet.update({ where: { idPallet: pallet.idPallet }, data: { estado: 'PATIO', version: { increment: 1 } } });
    await tx.palletPosicion.upsert({
      where: { idPallet: pallet.idPallet },
      update: { idPosicion: posPatio.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
      create: { idPallet: pallet.idPallet, idPosicion: posPatio.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
    });
    return { idPosicionDestino: posPatio.idPosicion, nivelDestinoFinal: null };
  }

  const layout = crearLayoutDefecto(estadoActual.limitesDb);
  const infoDestino = layout[input.destino];
  if (!infoDestino || infoDestino.tipo === 'BLOQUEADA' || infoDestino.tipo === 'NO_EXISTE') {
    throw new ServiceError(`La posición ${input.destino} no existe o está bloqueada.`, 400);
  }

  const filaDest = input.destino[0];
  const colDest = input.destino.slice(1);
  const torreDestino = estadoActual.palletPosicionesCamara
    .filter(pp => pp.posicion.fila === filaDest && pp.posicion.columna === colDest && pp.idPallet !== pallet.idPallet)
    .sort((a, b) => a.posicion.nivel - b.posicion.nivel);

  const siguienteNivel = torreDestino.length + 1;
  if (siguienteNivel > infoDestino.maxNiveles) {
    throw new ServiceError(`La posición ${input.destino} ya está llena (${torreDestino.length}/${infoDestino.maxNiveles}).`, 409);
  }
  if (input.nivelDestino && input.nivelDestino !== siguienteNivel) {
    throw new ServiceError(`El nivel esperado de ${input.destino} cambió (ahora corresponde nivel ${siguienteNivel}). Recalcula el plan.`, 409);
  }

  if (!opciones.esReverso) {
    const envaseMotor = normalizarEnvase(pallet.tipoEnvase.nombreEnvase);
    if (envaseMotor === 'LATA' && !esEspecial(estiloNombre) && torreDestino.length > 0) {
      throw new ServiceError(`Las latas solo pueden ir en nivel 1 de ${input.destino}.`, 409);
    }
    if (torreDestino.length > 0) {
      const tope = torreDestino[torreDestino.length - 1].pallet.tipoEnvase.nombreEnvase;
      const topeEnvase = normalizarEnvase(tope);
      if (topeEnvase === 'LATA' || topeEnvase === 'PETAINER') {
        throw new ServiceError(`No se puede apilar encima de ${tope} en ${input.destino}.`, 409);
      }
    }
  }

  const posDestino = await tx.posicion.upsert({
    where: {
      idBodega_fila_columna_nivel: {
        idBodega: estadoActual.camara.idBodega,
        fila: filaDest,
        columna: colDest,
        nivel: siguienteNivel,
      },
    },
    create: {
      idBodega: estadoActual.camara.idBodega,
      fila: filaDest,
      columna: colDest,
      nivel: siguienteNivel,
      espacioFisico: `${filaDest}${colDest}-N${siguienteNivel}`,
    },
    update: {},
  });

  await tx.pallet.update({ where: { idPallet: pallet.idPallet }, data: { estado: 'EN_CAMARA', version: { increment: 1 } } });
  await tx.palletPosicion.upsert({
    where: { idPallet: pallet.idPallet },
    update: { idPosicion: posDestino.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
    create: { idPallet: pallet.idPallet, idPosicion: posDestino.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
  });

  return { idPosicionDestino: posDestino.idPosicion, nivelDestinoFinal: siguienteNivel };
}
