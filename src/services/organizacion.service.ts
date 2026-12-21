import crypto from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEstiloToFrontend } from '../lib/mappers';
import { fechasEnvasado } from './pallet-fecha.service';
import {
  crearLayoutDefecto,
  esEspecial,
  normalizarEnvase,
  OrganizacionValidationError,
  PATIO,
  planificarOrganizacion,
  type EntradaCamaraItem,
  type PalletMotor,
  type ResultadoPlanOrganizacion,
} from '../lib/organizacion-motor';
import type { EjecutarPasoOrganizacionInput } from '../schemas/organizacion.schema';

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface PlanOrganizacionResponse extends ResultadoPlanOrganizacion {
  organizacionId: string;
  firmaEstado: string;
  generadoEn: string;
}

export interface EjecutarPasoResponse {
  guardado: true;
  organizacionId: string;
  pasoNumero: number;
  firmaEstado: string;
  movimiento: {
    palletId: number;
    origen: string;
    nivelOrigen: number | null;
    destino: string;
    nivelDestino: number | null;
  };
}

function calcularFirmaEstado(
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

async function cargarEstadoActual(db: DbClient) {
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
      where: {
        posicion: { idBodega: camara.idBodega },
        pallet: { estado: 'EN_CAMARA' },
      },
      include: {
        posicion: true,
        pallet: {
          include: {
            lote: { include: { tipoCerveza: true } },
            tipoEnvase: true,
          },
        },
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

export async function obtenerPlanOrganizacion(
  actorId: number,
  db: PrismaClient = prisma,
): Promise<PlanOrganizacionResponse> {
  const actor = await db.usuario.findUnique({
    where: { idUsuario: actorId },
    select: { estado: true },
  });
  if (!actor?.estado) {
    throw new ServiceError('Tu cuenta no está activa.', 403);
  }

  const { palletPosicionesCamara, palletsPatio, limitesDb, firmaEstado } = await cargarEstadoActual(db);
  const todosPallets = [
    ...palletPosicionesCamara.map(pp => pp.pallet),
    ...palletsPatio,
  ];
  const fechas = await fechasEnvasado(db, todosPallets);
  const ahoraMs = Date.now();

  const aPalletMotor = (
    pallet: typeof todosPallets[number],
    enPatio: boolean,
    fechaRefPatio?: Date,
  ): PalletMotor => {
    const refMs = (fechaRefPatio ?? pallet.fechaIngreso).getTime();
    const horasFuera = enPatio ? Math.max(0, Math.round(((ahoraMs - refMs) / 3_600_000) * 10) / 10) : 0;
    const envase = normalizarEnvase(pallet.tipoEnvase.nombreEnvase);
    return {
      id: pallet.idPallet,
      lote: pallet.lote.codigoLote,
      estilo: mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza),
      envase,
      envaseNombre: pallet.tipoEnvase.nombreEnvase,
      cantidad: pallet.cantidadProductos,
      envasado: fechas.get(pallet.idPallet) ?? pallet.lote.fechaProducida.toISOString().slice(0, 10),
      horasFuera,
      horasMaxFuera: pallet.lote.tipoCerveza.horasMaxFueraACamara,
    };
  };

  try {
    const enCamara: EntradaCamaraItem[] = palletPosicionesCamara.map(pp => ({
      celda: `${pp.posicion.fila}${pp.posicion.columna}`,
      nivel: pp.posicion.nivel,
      pallet: aPalletMotor(pp.pallet, false),
    }));
    const enPatio: PalletMotor[] = palletsPatio.map(p =>
      aPalletMotor(p, true, p.posicionActual?.fechaIngreso ?? p.fechaIngreso),
    );

    const resultado = planificarOrganizacion(enCamara, enPatio, { limitesDb });
    const organizacionId = `ORG-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    return {
      ...resultado,
      organizacionId,
      firmaEstado,
      generadoEn: new Date().toISOString(),
    };
  } catch (error) {
    if (error instanceof OrganizacionValidationError) {
      throw new ServiceError(error.message, 400);
    }
    throw error;
  }
}

export async function ejecutarPasoOrganizacion(
  actorId: number,
  input: EjecutarPasoOrganizacionInput,
  db: PrismaClient = prisma,
): Promise<EjecutarPasoResponse> {
  return db.$transaction(async tx => {
    const actor = await tx.usuario.findUnique({
      where: { idUsuario: actorId },
      select: { estado: true },
    });
    if (!actor?.estado) {
      throw new ServiceError('Tu cuenta no está activa.', 403);
    }

    const estadoActual = await cargarEstadoActual(tx);
    if (estadoActual.firmaEstado !== input.firmaEstado) {
      throw new ServiceError(
        'La cámara o el patio cambiaron mientras organizabas. Los pasos restantes caducaron; se recalculará el plan desde el estado actual.',
        409,
      );
    }

    const { camara, patioBodega, limitesDb } = estadoActual;
    if ((input.origen === PATIO || input.destino === PATIO) && !patioBodega) {
      throw new ServiceError('El Patio no está configurado en la base de datos.', 409);
    }

    const pallet = await tx.pallet.findUnique({
      where: { idPallet: input.palletId },
      include: {
        lote: { include: { tipoCerveza: true } },
        tipoEnvase: true,
        posicionActual: { include: { posicion: true } },
      },
    });
    if (!pallet) {
      throw new ServiceError(`El pallet #${input.palletId} ya no existe.`, 404);
    }

    const envaseMotor = normalizarEnvase(pallet.tipoEnvase.nombreEnvase);
    const estiloNombre = mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza);
    const now = new Date();

    // 1. Validar origen y obtener idPosicionOrigen
    let idPosicionOrigen: number | null = pallet.posicionActual?.idPosicion ?? null;
    let nivelOrigen: number | null = null;
    let origenCeldaCamara: { fila: string; columna: string } | null = null;

    if (input.origen === PATIO) {
      if (pallet.estado !== 'PATIO') {
        throw new ServiceError(`El pallet #${pallet.idPallet} ya no está en el Patio. Recalcula el plan.`, 409);
      }
      if (!idPosicionOrigen && patioBodega) {
        const posPatio = await tx.posicion.upsert({
          where: { idBodega_fila_columna_nivel: { idBodega: patioBodega.idBodega, fila: 'P', columna: '1', nivel: 1 } },
          create: { idBodega: patioBodega.idBodega, fila: 'P', columna: '1', nivel: 1 },
          update: {},
        });
        idPosicionOrigen = posPatio.idPosicion;
      }
    } else {
      const filaOrig = input.origen[0];
      const colOrig = input.origen.slice(1);
      if (
        pallet.estado !== 'EN_CAMARA' ||
        !pallet.posicionActual ||
        pallet.posicionActual.posicion.idBodega !== camara.idBodega ||
        pallet.posicionActual.posicion.fila !== filaOrig ||
        pallet.posicionActual.posicion.columna !== colOrig
      ) {
        throw new ServiceError(`El pallet #${pallet.idPallet} ya no está en ${input.origen}. Recalcula el plan.`, 409);
      }
      nivelOrigen = pallet.posicionActual.posicion.nivel;
      origenCeldaCamara = { fila: filaOrig, columna: colOrig };

      // Validar que se saca por el tope de la torre.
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
    }

    // 2. Validar destino y aplicar movimiento
    let idPosicionDestino: number;
    let nivelDestinoFinal: number | null = null;

    if (input.destino === PATIO) {
      const posPatio = await tx.posicion.upsert({
        where: { idBodega_fila_columna_nivel: { idBodega: patioBodega!.idBodega, fila: 'P', columna: '1', nivel: 1 } },
        create: { idBodega: patioBodega!.idBodega, fila: 'P', columna: '1', nivel: 1 },
        update: {},
      });
      idPosicionDestino = posPatio.idPosicion;

      await tx.pallet.update({
        where: { idPallet: pallet.idPallet },
        data: { estado: 'PATIO', version: { increment: 1 } },
      });
      await tx.palletPosicion.upsert({
        where: { idPallet: pallet.idPallet },
        update: { idPosicion: posPatio.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
        create: { idPallet: pallet.idPallet, idPosicion: posPatio.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
      });
    } else {
      const layout = crearLayoutDefecto(limitesDb);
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
      if (envaseMotor === 'LATA' && !esEspecial(estiloNombre) && torreDestino.length > 0) {
        throw new ServiceError(`Las latas solo pueden ir en nivel 1 de ${input.destino}.`, 409);
      }
      if (torreDestino.length > 0) {
        const topeEnvase = normalizarEnvase(torreDestino[torreDestino.length - 1].pallet.tipoEnvase.nombreEnvase);
        if (topeEnvase === 'LATA' || topeEnvase === 'PETAINER') {
          throw new ServiceError(`No se puede apilar encima de ${torreDestino[torreDestino.length - 1].pallet.tipoEnvase.nombreEnvase} en ${input.destino}.`, 409);
        }
      }

      const posDestino = await tx.posicion.upsert({
        where: {
          idBodega_fila_columna_nivel: {
            idBodega: camara.idBodega,
            fila: filaDest,
            columna: colDest,
            nivel: siguienteNivel,
          },
        },
        create: {
          idBodega: camara.idBodega,
          fila: filaDest,
          columna: colDest,
          nivel: siguienteNivel,
          espacioFisico: `${filaDest}${colDest}-N${siguienteNivel}`,
        },
        update: {},
      });
      idPosicionDestino = posDestino.idPosicion;
      nivelDestinoFinal = siguienteNivel;

      await tx.pallet.update({
        where: { idPallet: pallet.idPallet },
        data: { estado: 'EN_CAMARA', version: { increment: 1 } },
      });
      await tx.palletPosicion.upsert({
        where: { idPallet: pallet.idPallet },
        update: { idPosicion: posDestino.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
        create: { idPallet: pallet.idPallet, idPosicion: posDestino.idPosicion, cantidad: pallet.cantidadProductos, fechaIngreso: now },
      });
    }

    // 3. Registrar Movimiento (destino: null para que actividad.service.ts lo clasifique como Movimiento)
    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: pallet.idPallet,
        idPosicionOrigen,
        idPosicionDestino,
        fechaMovimiento: now,
        cantidad: pallet.cantidadProductos,
        destino: null,
      },
    });

    // 4. Registrar Auditoría agrupada por organizacionId (HU-15 CA-09)
    const antes = origenCeldaCamara ? `${input.origen} · Nivel ${nivelOrigen}` : 'Patio';
    const despues = nivelDestinoFinal ? `${input.destino} · Nivel ${nivelDestinoFinal}` : 'Patio';
    await tx.auditoria.create({
      data: {
        idUsuario: actorId,
        idEntidad: pallet.idPallet,
        entidad: 'pallet',
        accion: 'ORGANIZAR_CAMARA',
        fechaHora: now,
        motivo: `Organización guiada (${input.organizacionId} · paso ${input.pasoNumero}/${input.totalPasos})`,
        detalle: JSON.stringify({
          organizacionId: input.organizacionId,
          pasoNumero: input.pasoNumero,
          totalPasos: input.totalPasos,
          lote: pallet.lote.codigoLote,
          estilo: estiloNombre,
          envase: pallet.tipoEnvase.nombreEnvase,
          cantidad: pallet.cantidadProductos,
          antes,
          despues,
        }),
      },
    });

    // 5. Recalcular firma del nuevo estado para encadenar el siguiente paso sin recarga completa
    const nuevoEstado = await cargarEstadoActual(tx);
    return {
      guardado: true,
      organizacionId: input.organizacionId,
      pasoNumero: input.pasoNumero,
      firmaEstado: nuevoEstado.firmaEstado,
      movimiento: {
        palletId: pallet.idPallet,
        origen: input.origen,
        nivelOrigen,
        destino: input.destino,
        nivelDestino: nivelDestinoFinal,
      },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}
