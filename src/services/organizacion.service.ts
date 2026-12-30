import crypto from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEstiloToFrontend } from '../lib/mappers';
import { fechasEnvasado } from './pallet-fecha.service';
import {
  hoyChileIso,
  OrganizacionValidationError,
  PATIO,
  planificarOrganizacion,
  type EntradaCamaraItem,
  type PalletMotor,
  type ResultadoPlanOrganizacion,
} from '../lib/organizacion-motor';
import type {
  DeshacerPasoOrganizacionInput,
  EjecutarPasoOrganizacionInput,
} from '../schemas/organizacion.schema';
import { registrarAuditoria } from './auditoria.service';
import {
  aplicarDestinoPaso,
  cargarEstadoActual,
  exigirActorActivo,
  mapearPalletAMotor,
  validarOrigenPaso,
} from './organizacion-helpers';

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

export interface DeshacerPasoResponse {
  deshecho: true;
  organizacionId: string;
  pasoNumero: number;
  firmaEstado: string;
  movimiento: {
    palletId: number;
    desde: string;
    nivelDesde: number | null;
    hacia: string;
    nivelHacia: number | null;
  };
}

export async function obtenerPlanOrganizacion(
  actorId: number,
  db: PrismaClient = prisma,
): Promise<PlanOrganizacionResponse> {
  await exigirActorActivo(db, actorId);

  const { palletPosicionesCamara, palletsPatio, limitesDb, firmaEstado } = await cargarEstadoActual(db);
  const todosPallets = [...palletPosicionesCamara.map(pp => pp.pallet), ...palletsPatio];
  const fechas = await fechasEnvasado(db, todosPallets);
  const ahoraMs = Date.now();

  try {
    const enCamara: EntradaCamaraItem[] = palletPosicionesCamara.map(pp => ({
      celda: `${pp.posicion.fila}${pp.posicion.columna}`,
      nivel: pp.posicion.nivel,
      pallet: mapearPalletAMotor(pp.pallet, fechas, ahoraMs, false),
    }));
    const enPatio: PalletMotor[] = palletsPatio.map(p =>
      mapearPalletAMotor(p, fechas, ahoraMs, true, p.posicionActual?.fechaIngreso ?? p.fechaIngreso),
    );

    const resultado = planificarOrganizacion(enCamara, enPatio, { limitesDb, hoyIso: hoyChileIso() });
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
    await exigirActorActivo(tx, actorId);

    const estadoActual = await cargarEstadoActual(tx);
    if (estadoActual.firmaEstado !== input.firmaEstado) {
      throw new ServiceError(
        'La cámara o el patio cambiaron mientras organizabas. Los pasos restantes caducaron; se recalculará el plan desde el estado actual.',
        409,
      );
    }
    if ((input.origen === PATIO || input.destino === PATIO) && !estadoActual.patioBodega) {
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
    if (!pallet) throw new ServiceError(`El pallet #${input.palletId} ya no existe.`, 404);

    const estiloNombre = mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza);
    const now = new Date();
    const origen = await validarOrigenPaso(tx, input, pallet, estadoActual);
    const destino = await aplicarDestinoPaso(tx, input, pallet, estiloNombre, estadoActual, now);

    // destino: null para que actividad.service.ts lo clasifique siempre como Movimiento (no Despacho).
    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: pallet.idPallet,
        idPosicionOrigen: origen.idPosicionOrigen,
        idPosicionDestino: destino.idPosicionDestino,
        fechaMovimiento: now,
        cantidad: pallet.cantidadProductos,
        destino: null,
      },
    });

    const antes = origen.enCamara ? `${input.origen} · Nivel ${origen.nivelOrigen}` : 'Patio';
    const despues = destino.nivelDestinoFinal ? `${input.destino} · Nivel ${destino.nivelDestinoFinal}` : 'Patio';
    const motivoPaso = input.manual
      ? `Organización guiada — posición elegida manualmente (${input.organizacionId} · paso ${input.pasoNumero}/${input.totalPasos})`
      : `Organización guiada (${input.organizacionId} · paso ${input.pasoNumero}/${input.totalPasos})`;
    await tx.auditoria.create({
      data: {
        idUsuario: actorId,
        idEntidad: pallet.idPallet,
        entidad: 'pallet',
        accion: 'ORGANIZAR_CAMARA',
        fechaHora: now,
        motivo: motivoPaso,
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
          ...(input.manual ? { manual: true, destinoSugerido: input.destinoSugerido ?? null } : {}),
          ...(input.excepcionFifo ? { excepcionFifo: true, lotesBloqueados: input.lotesBloqueados ?? [] } : {}),
        }),
      },
    });

    if (input.excepcionFifo) {
      const lotesBloqueados = input.lotesBloqueados ?? [];
      await registrarAuditoria(tx, {
        idUsuario: actorId,
        idEntidad: pallet.idPallet,
        entidad: 'pallet',
        accion: 'MOVER_FUERA_FIFO',
        antes,
        despues,
        motivo: lotesBloqueados.length > 0
          ? `Ubicación manual fuera de orden FIFO en organización guiada (bloquea lotes: ${lotesBloqueados.join(', ')})`
          : 'Ubicación manual fuera de orden FIFO en organización guiada',
        fechaHora: now,
        detalleExtra: {
          organizacionId: input.organizacionId,
          lote: pallet.lote.codigoLote,
          estilo: estiloNombre,
          lotesBloqueados,
          manual: true,
        },
      });
    }

    const nuevoEstado = await cargarEstadoActual(tx);
    return {
      guardado: true,
      organizacionId: input.organizacionId,
      pasoNumero: input.pasoNumero,
      firmaEstado: nuevoEstado.firmaEstado,
      movimiento: {
        palletId: pallet.idPallet,
        origen: input.origen,
        nivelOrigen: origen.nivelOrigen,
        destino: input.destino,
        nivelDestino: destino.nivelDestinoFinal,
      },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

export async function deshacerPasoOrganizacion(
  actorId: number,
  input: DeshacerPasoOrganizacionInput,
  db: PrismaClient = prisma,
): Promise<DeshacerPasoResponse> {
  return db.$transaction(async tx => {
    await exigirActorActivo(tx, actorId);

    const estadoActual = await cargarEstadoActual(tx);
    if (estadoActual.firmaEstado !== input.firmaEstado) {
      throw new ServiceError(
        'La cámara o el patio cambiaron después de ese paso. No es posible deshacerlo automáticamente; se recalculará el plan desde el estado actual.',
        409,
      );
    }
    if ((input.origenOriginal === PATIO || input.destinoActual === PATIO) && !estadoActual.patioBodega) {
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
    if (!pallet) throw new ServiceError(`El pallet #${input.palletId} ya no existe.`, 404);

    const estiloNombre = mapEstiloToFrontend(pallet.lote.tipoCerveza.nombreCerveza);
    const now = new Date();
    const pasoReverso: EjecutarPasoOrganizacionInput = {
      organizacionId: input.organizacionId,
      pasoNumero: input.pasoNumero,
      totalPasos: input.totalPasos,
      palletId: input.palletId,
      origen: input.destinoActual,
      destino: input.origenOriginal,
      nivelDestino: input.nivelOrigenOriginal ?? null,
      firmaEstado: input.firmaEstado,
    };

    const desde = await validarOrigenPaso(tx, pasoReverso, pallet, estadoActual);
    if (
      desde.enCamara &&
      input.nivelDestinoActual &&
      desde.nivelOrigen !== input.nivelDestinoActual
    ) {
      throw new ServiceError(
        `El pallet #${pallet.idPallet} ya no está en el nivel ${input.nivelDestinoActual} de ${input.destinoActual}. Recalcula el plan.`,
        409,
      );
    }
    const hacia = await aplicarDestinoPaso(tx, pasoReverso, pallet, estiloNombre, estadoActual, now, { esReverso: true });

    await tx.movimiento.create({
      data: {
        idUsuario: actorId,
        idPallet: pallet.idPallet,
        idPosicionOrigen: desde.idPosicionOrigen,
        idPosicionDestino: hacia.idPosicionDestino,
        fechaMovimiento: now,
        cantidad: pallet.cantidadProductos,
        destino: null,
      },
    });

    const antes = desde.enCamara ? `${input.destinoActual} · Nivel ${desde.nivelOrigen}` : 'Patio';
    const despues = hacia.nivelDestinoFinal ? `${input.origenOriginal} · Nivel ${hacia.nivelDestinoFinal}` : 'Patio';
    await registrarAuditoria(tx, {
      idUsuario: actorId,
      idEntidad: pallet.idPallet,
      entidad: 'pallet',
      accion: 'DESHACER_ORGANIZAR_CAMARA',
      antes,
      despues,
      motivo: `Paso deshecho en organización guiada (${input.organizacionId} · paso ${input.pasoNumero}/${input.totalPasos})`,
      fechaHora: now,
      detalleExtra: {
        organizacionId: input.organizacionId,
        pasoNumero: input.pasoNumero,
        totalPasos: input.totalPasos,
        lote: pallet.lote.codigoLote,
        estilo: estiloNombre,
        envase: pallet.tipoEnvase.nombreEnvase,
        cantidad: pallet.cantidadProductos,
        deshecho: true,
      },
    });

    const nuevoEstado = await cargarEstadoActual(tx);
    return {
      deshecho: true,
      organizacionId: input.organizacionId,
      pasoNumero: input.pasoNumero,
      firmaEstado: nuevoEstado.firmaEstado,
      movimiento: {
        palletId: pallet.idPallet,
        desde: input.destinoActual,
        nivelDesde: desde.nivelOrigen,
        hacia: input.origenOriginal,
        nivelHacia: hacia.nivelDestinoFinal,
      },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}
