import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import {
  DESTINO_ARMADO_BODEGA_2,
  DESTINO_DESARMADO_BODEGA_2,
  DESTINO_TRASPASO_PATIO,
} from '../lib/movimientos';
import { planificarPalletsDesdeBodega2 } from '../lib/traspasos-armado';
import {
  camaraAPatioSchema,
  desdeBodega2Schema,
  haciaBodega2Schema,
  patioACamaraSchema,
} from '../schemas/traspasos.schema';
import { palletPermissions } from './pallet-permissions.service';
import { findEnvaseCajaLatas } from './bodega2.service';
import { validarDestino, type Location } from './pallet-operations.service';

const FILAS = ['A', 'B', 'C', 'D'] as const;
const cellCode = (loc: { row: number; col: number }) => `${FILAS[loc.row]}${loc.col + 1}`;
const posKey = (fila: string, columna: string, nivel: number) => `${fila}:${columna}:${nivel}`;

function parseOrThrow<T>(result: { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }): T {
  if (!result.success) {
    throw new ServiceError(result.error.issues[0]?.message ?? 'Datos de traspaso inválidos.', 400);
  }
  return result.data;
}

async function exigirPermisoTraspasos(actorId: number, tx: Prisma.TransactionClient) {
  if (!(await palletPermissions(actorId, tx)).editar) {
    throw new ServiceError('Tu cargo no tiene permiso para realizar traspasos.', 403);
  }
}

async function compactarCeldasCamara(
  tx: Prisma.TransactionClient,
  actorId: number,
  idBodega: number,
  celdas: { fila: string; columna: string }[],
  now: Date,
) {
  const unicas = Array.from(new Map(celdas.map(c => [`${c.fila}:${c.columna}`, c])).values());
  for (const celda of unicas) {
    const remaining = await tx.palletPosicion.findMany({
      where: {
        posicion: { idBodega, fila: celda.fila, columna: celda.columna },
        pallet: { estado: 'EN_CAMARA' },
      },
      include: { posicion: true },
      orderBy: { posicion: { nivel: 'asc' } },
    });
    if (!remaining.length) continue;
    const levels = await tx.posicion.findMany({
      where: { idBodega, fila: celda.fila, columna: celda.columna },
      orderBy: { nivel: 'asc' },
    });
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const target = levels.find(p => p.nivel === i + 1);
      if (!target) throw new ServiceError(`La torre ${celda.fila}${celda.columna} no tiene todos los niveles configurados.`, 409);
      if (target.idPosicion === item.idPosicion) continue;
      await tx.palletPosicion.update({ where: { idPallet: item.idPallet }, data: { idPosicion: target.idPosicion } });
      await tx.movimiento.create({
        data: {
          idUsuario: actorId,
          idPallet: item.idPallet,
          idPosicionOrigen: item.idPosicion,
          idPosicionDestino: target.idPosicion,
          fechaMovimiento: now,
          cantidad: item.cantidad,
        },
      });
    }
  }
}

function validarApiladoConPetainer(
  tipoEnvase: string,
  destino: Location,
  stack: { lata: boolean; petainer: boolean; nivel: number }[],
  nivelesConfigurados: number,
) {
  const lata = tipoEnvase === 'Lata';
  const petainer = tipoEnvase === 'Petainer';
  validarDestino(lata, destino, stack, nivelesConfigurados);
  // DPO-012 / HU-06 CA-05: el Petainer nunca lleva nada encima (siempre ocupa el tope).
  if (petainer && destino.nivel !== stack.length + 1) {
    throw new ServiceError(`El Petainer debe ubicarse en el nivel superior de ${cellCode(destino)}.`, 400);
  }
  const petainerExistente = stack.find(p => p.petainer);
  if (petainerExistente && destino.nivel > petainerExistente.nivel) {
    throw new ServiceError(`No se puede apilar sobre un Petainer en ${cellCode(destino)}.`, 409);
  }
}

// ── 1. Traspaso Patio → Cámara ───────────────────────────────────────────────

export async function traspasarPatioACamara(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(patioACamaraSchema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(actorId, tx);

    const camara = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } });
    if (!camara) throw new ServiceError('No se encontró la cámara de frío principal.', 404);

    const [positions, occupiedEntries] = await Promise.all([
      tx.posicion.findMany({ where: { idBodega: camara.idBodega } }),
      tx.palletPosicion.findMany({
        where: { posicion: { idBodega: camara.idBodega }, pallet: { estado: 'EN_CAMARA' } },
        include: { posicion: true, pallet: { include: { tipoEnvase: true } } },
      }),
    ]);

    const positionByKey = new Map(positions.map(p => [posKey(p.fila, p.columna, p.nivel), p]));
    const levelsByCell = new Map<string, number>();
    for (const p of positions) {
      const key = `${p.fila}:${p.columna}`;
      levelsByCell.set(key, (levelsByCell.get(key) ?? 0) + 1);
    }

    type VirtualCamaraItem = {
      idPallet: number;
      idPosicion: number;
      cantidad: number;
      fila: string;
      columna: string;
      nivel: number;
      lata: boolean;
      petainer: boolean;
    };

    const virtualItems: VirtualCamaraItem[] = occupiedEntries.map(e => {
      const mapped = mapEnvaseToFrontend(e.pallet.tipoEnvase.nombreEnvase);
      return {
        idPallet: e.idPallet,
        idPosicion: e.idPosicion,
        cantidad: e.cantidad,
        fila: e.posicion.fila,
        columna: e.posicion.columna,
        nivel: e.posicion.nivel,
        lata: mapped === 'Lata',
        petainer: mapped === 'Petainer',
      };
    });

    const now = new Date();
    const resultados: { idPallet: number; lote: string; posicion: string }[] = [];

    for (const item of input.items) {
      const pallet = await tx.pallet.findUnique({
        where: { idPallet: item.idPallet },
        include: {
          lote: { include: { tipoCerveza: true } },
          tipoEnvase: true,
          posicionActual: { include: { posicion: { include: { bodega: true } } } },
        },
      });
      const current = pallet?.posicionActual;
      if (!pallet || !current || pallet.estado !== 'PATIO' || current.posicion.bodega.tipo !== 'PATIO') {
        throw new ServiceError(`El pallet #${item.idPallet} ya no está disponible en Patio. Actualiza la pantalla.`, 409);
      }

      const fila = FILAS[item.posicion.row];
      const columna = String(item.posicion.col + 1);
      const nivelesConfigurados = levelsByCell.get(`${fila}:${columna}`) ?? 0;
      const tipoEnvase = mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase);

      const stack = virtualItems
        .filter(v => v.fila === fila && v.columna === columna)
        .sort((a, b) => a.nivel - b.nivel);

      validarApiladoConPetainer(tipoEnvase, item.posicion, stack, nivelesConfigurados);

      // Si se inserta por debajo de pallets existentes, desplazar niveles superiores hacia arriba.
      for (const existing of stack.slice().reverse()) {
        if (existing.nivel < item.posicion.nivel) continue;
        const nuevoNivel = existing.nivel + 1;
        const nextPos = positionByKey.get(posKey(fila, columna, nuevoNivel));
        if (!nextPos) throw new ServiceError(`No hay espacio para desplazar la torre en ${fila}${columna}.`, 409);
        await tx.palletPosicion.update({
          where: { idPallet: existing.idPallet },
          data: { idPosicion: nextPos.idPosicion },
        });
        await tx.movimiento.create({
          data: {
            idUsuario: actorId,
            idPallet: existing.idPallet,
            idPosicionOrigen: existing.idPosicion,
            idPosicionDestino: nextPos.idPosicion,
            fechaMovimiento: now,
            cantidad: existing.cantidad,
          },
        });
        existing.nivel = nuevoNivel;
        existing.idPosicion = nextPos.idPosicion;
      }

      const targetPos = positionByKey.get(posKey(fila, columna, item.posicion.nivel));
      if (!targetPos) throw new ServiceError(`La posición ${fila}${columna} · Nivel ${item.posicion.nivel} no existe en Cámara.`, 400);

      await tx.pallet.update({
        where: { idPallet: pallet.idPallet },
        data: { estado: 'EN_CAMARA', version: { increment: 1 } },
      });
      await tx.palletPosicion.update({
        where: { idPallet: pallet.idPallet },
        data: { idPosicion: targetPos.idPosicion, fechaIngreso: now },
      });
      await tx.movimiento.create({
        data: {
          idUsuario: actorId,
          idPallet: pallet.idPallet,
          idPosicionOrigen: current.idPosicion,
          idPosicionDestino: targetPos.idPosicion,
          fechaMovimiento: now,
          cantidad: current.cantidad,
        },
      });
      const posicionDestino = `${fila}${columna} · Nivel ${item.posicion.nivel}`;
      await tx.auditoria.create({
        data: {
          idUsuario: actorId,
          idEntidad: pallet.idPallet,
          entidad: 'pallet',
          accion: 'TRASPASO_PATIO_CAMARA',
          fechaHora: now,
          detalle: JSON.stringify({
            lote: pallet.lote.codigoLote,
            estilo: pallet.lote.tipoCerveza.nombreCerveza,
            envase: pallet.tipoEnvase.nombreEnvase,
            cantidad: current.cantidad,
            ubicacionOrigen: current.posicion.bodega.nombre,
            posicionDestino,
            estadoAnterior: 'PATIO',
            estadoNuevo: 'EN_CAMARA',
          }),
        },
      });

      virtualItems.push({
        idPallet: pallet.idPallet,
        idPosicion: targetPos.idPosicion,
        cantidad: current.cantidad,
        fila,
        columna,
        nivel: item.posicion.nivel,
        lata: tipoEnvase === 'Lata',
        petainer: tipoEnvase === 'Petainer',
      });
      resultados.push({ idPallet: pallet.idPallet, lote: pallet.lote.codigoLote, posicion: posicionDestino });
    }

    return { traspasados: resultados.length, pallets: resultados };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

// ── 2. Traspaso Cámara → Patio (uno o varios pallets) ───────────────────────

export async function traspasarCamaraAPatio(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(camaraAPatioSchema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(actorId, tx);

    const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
    if (!patio) throw new ServiceError('El Patio no está configurado.', 409);

    const target = await tx.posicion.upsert({
      where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
      create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 },
      update: {},
    });

    const now = new Date();
    const celdasAfectadas: { fila: string; columna: string }[] = [];
    let idCamara: number | null = null;

    for (const idPallet of input.palletIds) {
      const pallet = await tx.pallet.findUnique({
        where: { idPallet },
        include: {
          lote: { include: { tipoCerveza: true } },
          tipoEnvase: true,
          posicionActual: { include: { posicion: { include: { bodega: true } } } },
        },
      });
      const current = pallet?.posicionActual;
      if (!pallet || !current || pallet.estado !== 'EN_CAMARA' || current.posicion.bodega.tipo !== 'CAMARA_FRIO_1') {
        throw new ServiceError(`El pallet #${idPallet} ya no está disponible en la cámara. Actualiza la pantalla.`, 409);
      }

      const origin = current.posicion;
      idCamara = origin.idBodega;
      celdasAfectadas.push({ fila: origin.fila, columna: origin.columna });

      await tx.pallet.update({
        where: { idPallet },
        data: { estado: 'PATIO', version: { increment: 1 } },
      });
      await tx.palletPosicion.update({
        where: { idPallet },
        data: { idPosicion: target.idPosicion, fechaIngreso: now },
      });
      await tx.movimiento.create({
        data: {
          idUsuario: actorId,
          idPallet,
          idPosicionOrigen: current.idPosicion,
          idPosicionDestino: target.idPosicion,
          fechaMovimiento: now,
          cantidad: current.cantidad,
          destino: DESTINO_TRASPASO_PATIO,
        },
      });
      await tx.auditoria.create({
        data: {
          idUsuario: actorId,
          idEntidad: idPallet,
          entidad: 'pallet',
          accion: 'TRASPASO_CAMARA_PATIO',
          fechaHora: now,
          detalle: JSON.stringify({
            lote: pallet.lote.codigoLote,
            estilo: pallet.lote.tipoCerveza.nombreCerveza,
            envase: pallet.tipoEnvase.nombreEnvase,
            cantidad: current.cantidad,
            posicionOrigen: `${origin.fila}${origin.columna} · Nivel ${origin.nivel}`,
            estadoAnterior: 'EN_CAMARA',
            estadoNuevo: 'PATIO',
            ubicacionDestino: patio.nombre,
          }),
        },
      });
    }

    if (idCamara !== null && celdasAfectadas.length) {
      await compactarCeldasCamara(tx, actorId, idCamara, celdasAfectadas, now);
    }

    return { traspasados: input.palletIds.length, palletIds: input.palletIds };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

// ── 3. Traspaso hacia Bodega 2 (Desarmar pallets de cajas de latas — CA-06) ─

export async function traspasarHaciaBodega2(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(haciaBodega2Schema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(actorId, tx);

    const bodega2 = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_2' } });
    if (!bodega2) throw new ServiceError('Bodega 2 no está configurada en la base de datos.', 409);

    const estadoEsperado = input.origen === 'PATIO' ? 'PATIO' : 'EN_CAMARA';
    const now = new Date();
    const celdasAfectadas: { fila: string; columna: string }[] = [];
    let idCamara: number | null = null;
    let totalCajasSumadas = 0;
    const resumenMap = new Map<number, { idLote: number; lote: string; cerveza: string; cajasSumadas: number; stockNuevo: number }>();

    for (const idPallet of input.palletIds) {
      const pallet = await tx.pallet.findUnique({
        where: { idPallet },
        include: {
          lote: { include: { tipoCerveza: true } },
          tipoEnvase: true,
          posicionActual: { include: { posicion: { include: { bodega: true } } } },
        },
      });
      const current = pallet?.posicionActual;
      if (!pallet || !current || pallet.estado !== estadoEsperado || current.posicion.bodega.tipo !== input.origen) {
        const ubicacionTexto = input.origen === 'PATIO' ? 'Patio' : 'Cámara de frío';
        throw new ServiceError(`El pallet #${idPallet} ya no está disponible en ${ubicacionTexto}. Actualiza la pantalla.`, 409);
      }

      // HU-18 CA-01: Bodega 2 almacena solo cajas de latas.
      if (mapEnvaseToFrontend(pallet.tipoEnvase.nombreEnvase) !== 'Lata') {
        throw new ServiceError(
          `Bodega 2 almacena solo cajas de latas. El pallet #${idPallet} es de ${pallet.tipoEnvase.nombreEnvase}.`,
          400,
        );
      }

      const cajas = current.cantidad;
      const origin = current.posicion;
      if (input.origen === 'CAMARA_FRIO_1') {
        idCamara = origin.idBodega;
        celdasAfectadas.push({ fila: origin.fila, columna: origin.columna });
      }

      const stockActual = await tx.stockBodega2.findUnique({
        where: { idBodega_idLote: { idBodega: bodega2.idBodega, idLote: pallet.idLote } },
      });
      const stockAnterior = stockActual?.cantidadCajas ?? 0;
      const stockNuevo = stockAnterior + cajas;

      await tx.stockBodega2.upsert({
        where: { idBodega_idLote: { idBodega: bodega2.idBodega, idLote: pallet.idLote } },
        create: {
          idBodega: bodega2.idBodega,
          idLote: pallet.idLote,
          cantidadCajas: cajas,
          fechaActualizacion: now,
        },
        update: {
          cantidadCajas: stockNuevo,
          fechaActualizacion: now,
        },
      });

      await tx.pallet.update({
        where: { idPallet },
        data: { estado: 'DESARMADO', version: { increment: 1 } },
      });
      await tx.palletPosicion.delete({ where: { idPallet } });

      await tx.movimiento.create({
        data: {
          idUsuario: actorId,
          idPallet,
          idPosicionOrigen: current.idPosicion,
          idPosicionDestino: null,
          fechaMovimiento: now,
          cantidad: cajas,
          destino: DESTINO_DESARMADO_BODEGA_2,
        },
      });
      await tx.auditoria.create({
        data: {
          idUsuario: actorId,
          idEntidad: idPallet,
          entidad: 'pallet',
          accion: 'DESARMAR_A_BODEGA_2',
          fechaHora: now,
          detalle: JSON.stringify({
            lote: pallet.lote.codigoLote,
            estilo: pallet.lote.tipoCerveza.nombreCerveza,
            envase: pallet.tipoEnvase.nombreEnvase,
            origen: input.origen === 'PATIO' ? origin.bodega.nombre : `${origin.fila}${origin.columna} · Nivel ${origin.nivel}`,
            cajasSumadas: cajas,
            stockAnteriorBodega2: stockAnterior,
            stockNuevoBodega2: stockNuevo,
            estadoAnterior: estadoEsperado,
            estadoNuevo: 'DESARMADO',
          }),
        },
      });

      totalCajasSumadas += cajas;
      const prev = resumenMap.get(pallet.idLote);
      resumenMap.set(pallet.idLote, {
        idLote: pallet.idLote,
        lote: pallet.lote.codigoLote,
        cerveza: pallet.lote.tipoCerveza.nombreCerveza,
        cajasSumadas: (prev?.cajasSumadas ?? 0) + cajas,
        stockNuevo,
      });
    }

    if (idCamara !== null && celdasAfectadas.length) {
      await compactarCeldasCamara(tx, actorId, idCamara, celdasAfectadas, now);
    }

    return {
      desarmados: input.palletIds.length,
      totalCajasSumadas,
      resumenPorLote: Array.from(resumenMap.values()),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

// ── 4. Traspaso desde Bodega 2 (Armar pallets hacia Patio o Cámara — CA-07..11)

export async function traspasarDesdeBodega2(actorId: number, raw: unknown, client = prisma) {
  const input = parseOrThrow(desdeBodega2Schema.safeParse(raw));
  return client.$transaction(async tx => {
    await exigirPermisoTraspasos(actorId, tx);

    const [bodega2, destinoBodega, envaseLatas] = await Promise.all([
      tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_2' } }),
      tx.bodega.findFirst({ where: { tipo: input.destino } }),
      findEnvaseCajaLatas(tx),
    ]);

    if (!bodega2) throw new ServiceError('Bodega 2 no está configurada en la base de datos.', 409);
    if (!destinoBodega) {
      throw new ServiceError(
        input.destino === 'PATIO' ? 'El Patio no está configurado.' : 'La Cámara de frío no está configurada.',
        409,
      );
    }
    if (!envaseLatas) {
      throw new ServiceError('No existe un tipo de envase de cajas de latas configurado.', 409);
    }

    // Validar stock disponible por cada lote antes de escribir nada (CA-10).
    const stockPorLote = new Map<
      number,
      { idStock: number; cantidadCajas: number; lote: { idLote: number; codigoLote: string; fechaProducida: Date; tipoCerveza: { nombreCerveza: string; vidaUtil: number } } }
    >();

    for (const item of input.items) {
      const registro = await tx.stockBodega2.findUnique({
        where: { idBodega_idLote: { idBodega: bodega2.idBodega, idLote: item.idLote } },
        include: { lote: { include: { tipoCerveza: true } } },
      });
      const disponible = registro?.cantidadCajas ?? 0;
      if (!registro || item.cantidadCajas > disponible) {
        const codigo = registro?.lote.codigoLote ?? `#${item.idLote}`;
        throw new ServiceError(
          `Stock insuficiente en Bodega 2 para el lote ${codigo}: solicitaste ${item.cantidadCajas} cajas y hay ${disponible} disponibles.`,
          409,
        );
      }
      stockPorLote.set(item.idLote, registro);
    }

    const plan = planificarPalletsDesdeBodega2(input.items, envaseLatas.cantidadMaxima);

    // Preparar posiciones destino.
    let patioPosicionId: number | null = null;
    const camaraPosicionesPlan: { idPosicion: number; etiqueta: string }[] = [];

    if (input.destino === 'PATIO') {
      const posPatio = await tx.posicion.upsert({
        where: { idBodega_fila_columna_nivel: { idBodega: destinoBodega.idBodega, fila: 'P', columna: '1', nivel: 1 } },
        create: { idBodega: destinoBodega.idBodega, fila: 'P', columna: '1', nivel: 1 },
        update: {},
      });
      patioPosicionId = posPatio.idPosicion;
    } else {
      const posicionesSolicitadas = input.posiciones ?? [];
      if (posicionesSolicitadas.length !== plan.length) {
        throw new ServiceError(
          `Debes seleccionar una celda en Cámara para cada uno de los ${plan.length} pallet(s) que se generarán.`,
          400,
        );
      }

      const [positions, occupiedEntries] = await Promise.all([
        tx.posicion.findMany({ where: { idBodega: destinoBodega.idBodega } }),
        tx.palletPosicion.findMany({
          where: { posicion: { idBodega: destinoBodega.idBodega }, pallet: { estado: 'EN_CAMARA' } },
          include: { posicion: true, pallet: { include: { tipoEnvase: true } } },
        }),
      ]);

      const positionByKey = new Map(positions.map(p => [posKey(p.fila, p.columna, p.nivel), p]));
      const levelsByCell = new Map<string, number>();
      for (const p of positions) {
        const key = `${p.fila}:${p.columna}`;
        levelsByCell.set(key, (levelsByCell.get(key) ?? 0) + 1);
      }

      const usadasEnBatch = new Set<string>();
      for (const loc of posicionesSolicitadas) {
        const fila = FILAS[loc.row];
        const columna = String(loc.col + 1);
        const celdaKey = `${fila}:${columna}`;
        if (usadasEnBatch.has(celdaKey)) {
          throw new ServiceError(`La celda ${fila}${columna} está repetida. Cada pallet de latas requiere su propia celda.`, 400);
        }
        const stack = occupiedEntries
          .filter(e => e.posicion.fila === fila && e.posicion.columna === columna)
          .map(e => ({
            lata: mapEnvaseToFrontend(e.pallet.tipoEnvase.nombreEnvase) === 'Lata',
            nivel: e.posicion.nivel,
          }));
        const niveles = levelsByCell.get(celdaKey) ?? 0;
        validarDestino(true, { row: loc.row, col: loc.col, nivel: 1 }, stack, niveles);
        const targetPos = positionByKey.get(posKey(fila, columna, 1));
        if (!targetPos) throw new ServiceError(`La celda ${fila}${columna} no está configurada en Cámara.`, 400);
        usadasEnBatch.add(celdaKey);
        camaraPosicionesPlan.push({ idPosicion: targetPos.idPosicion, etiqueta: `${fila}${columna} · Nivel 1` });
      }
    }

    const now = new Date();

    // Descontar stock de Bodega 2 por cada lote (CA-11).
    const cambiosStock = new Map<number, { anterior: number; nuevo: number }>();
    for (const item of input.items) {
      const reg = stockPorLote.get(item.idLote)!;
      const stockNuevo = reg.cantidadCajas - item.cantidadCajas;
      cambiosStock.set(item.idLote, { anterior: reg.cantidadCajas, nuevo: stockNuevo });
      if (stockNuevo === 0) {
        await tx.stockBodega2.delete({ where: { idStock: reg.idStock } });
      } else {
        await tx.stockBodega2.update({
          where: { idStock: reg.idStock },
          data: { cantidadCajas: stockNuevo, fechaActualizacion: now },
        });
      }
    }

    // Crear pallets nuevos en destino y registrar Movimiento + Auditoria.
    const palletsCreados: { idPallet: number; idLote: number; lote: string; cerveza: string; cantidadCajas: number; ubicacion: string }[] = [];
    const estadoNuevo = input.destino === 'PATIO' ? 'PATIO' : 'EN_CAMARA';

    for (let i = 0; i < plan.length; i++) {
      const paso = plan[i];
      const reg = stockPorLote.get(paso.idLote)!;
      const vencimiento = new Date(reg.lote.fechaProducida);
      vencimiento.setUTCDate(vencimiento.getUTCDate() + reg.lote.tipoCerveza.vidaUtil);

      const idPosicionDestino = input.destino === 'PATIO' ? patioPosicionId! : camaraPosicionesPlan[i].idPosicion;
      const ubicacionEtiqueta = input.destino === 'PATIO' ? destinoBodega.nombre : camaraPosicionesPlan[i].etiqueta;

      const creado = await tx.pallet.create({
        data: {
          idLote: paso.idLote,
          idEnvase: envaseLatas.idEnvase,
          cantidadProductos: paso.cantidadCajas,
          fechaCreacion: now,
          fechaIngreso: now,
          fechaVencimiento: vencimiento,
          estado: estadoNuevo,
        },
        select: { idPallet: true },
      });

      await tx.palletPosicion.create({
        data: {
          idPallet: creado.idPallet,
          idPosicion: idPosicionDestino,
          cantidad: paso.cantidadCajas,
          fechaIngreso: now,
        },
      });

      await tx.movimiento.create({
        data: {
          idUsuario: actorId,
          idPallet: creado.idPallet,
          idPosicionOrigen: null,
          idPosicionDestino,
          fechaMovimiento: now,
          cantidad: paso.cantidadCajas,
          destino: DESTINO_ARMADO_BODEGA_2,
        },
      });

      const cambio = cambiosStock.get(paso.idLote)!;
      await tx.auditoria.create({
        data: {
          idUsuario: actorId,
          idEntidad: creado.idPallet,
          entidad: 'pallet',
          accion: 'ARMAR_DESDE_BODEGA_2',
          fechaHora: now,
          detalle: JSON.stringify({
            lote: reg.lote.codigoLote,
            estilo: reg.lote.tipoCerveza.nombreCerveza,
            envase: envaseLatas.nombreEnvase,
            cantidadCajas: paso.cantidadCajas,
            maxCajasPorPallet: envaseLatas.cantidadMaxima,
            destino: ubicacionEtiqueta,
            estadoNuevo,
            stockAnteriorBodega2: cambio.anterior,
            stockNuevoBodega2: cambio.nuevo,
          }),
        },
      });

      palletsCreados.push({
        idPallet: creado.idPallet,
        idLote: paso.idLote,
        lote: reg.lote.codigoLote,
        cerveza: reg.lote.tipoCerveza.nombreCerveza,
        cantidadCajas: paso.cantidadCajas,
        ubicacion: ubicacionEtiqueta,
      });
    }

    return {
      destino: input.destino,
      maxCajasPorPallet: envaseLatas.cantidadMaxima,
      totalPallets: palletsCreados.length,
      totalCajas: input.items.reduce((acc, item) => acc + item.cantidadCajas, 0),
      palletsCreados,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}
