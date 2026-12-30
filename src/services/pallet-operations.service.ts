import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { canManagePallets } from './pallet-permissions.service';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { ServiceError } from '../lib/service-error';
import { registrarAuditoria } from './auditoria.service';

export interface ExcepcionFifoMovimiento {
  idPallet: number;
  lote: string;
  destino: string;
  fechaVencimiento?: string;
  palletsBloqueados: Array<{ idPallet: number; lote: string; fechaVencimiento?: string }>;
}

export class PalletOperationError extends ServiceError {
  constructor(message: string, status = 409) { super(message, status); }
}
export interface Location { row: number; col: number; nivel: number }
export interface Move { id: number; posicion: Location }
const same = (a: Location, b: Location) => a.row === b.row && a.col === b.col && a.nivel === b.nivel;
const cell = (a: Location, b: Location) => a.row === b.row && a.col === b.col;
const code = ({ row, col }: Location) => `${'ABCD'[row]}${col + 1}`;
function zoneAccepts({ row, col }: Location, lata: boolean) {
  const extraInferior = row === 3 && (col === 2 || (col === 1 && lata));
  return row >= 0 && row < 4 && (
    col === 3 ||
    extraInferior ||
    (row < 3 && lata && col >= 0 && col <= 2) ||
    (row < 3 && !lata && col >= 4 && col <= 5)
  );
}

export function validarDestino(lata: boolean, { row, col, nivel }: Location, stack: { lata: boolean; nivel: number }[], niveles: number) {
  if (!zoneAccepts({ row, col, nivel }, lata)) throw new PalletOperationError('El envase no corresponde a esa zona.', 400);
  // HU-05/06 CA-04: D4 admite máximo 2 niveles aunque una semilla antigua tuviera 4.
  const maxNiveles = row === 3 && col === 3 ? Math.min(niveles, 2) : niveles;
  if (!maxNiveles || stack.length >= maxNiveles || (lata && stack.length > 0) || stack.some(p => p.lata) || nivel < 1 || nivel > stack.length + 1 || stack.some((p, i) => p.nivel !== i + 1)) {
    throw new PalletOperationError('La posición está llena o no permite ese apilado. Actualiza la cámara.', 409);
  }
}

export async function palletOperation(actorId: number, operation:
  | { kind: 'dispatch'; id: number; destino: string; cantidad?: number }
  | { kind: 'dispatch-many'; ids: number[]; destino: string }
  | { kind: 'move'; moves: Move[]; expected?: Move[]; nota?: string }
  | { kind: 'layout'; moves: Move[]; expected: Move[]; excepcionesFifo?: ExcepcionFifoMovimiento[] }, client = prisma) {
  return client.$transaction(async tx => {
    const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
    if (!actor?.estado) throw new PalletOperationError('La cuenta no está activa.', 403);
    if (operation.kind === 'move' && operation.moves.length && !canManagePallets(actor.tipoUsuario.nombreTipo)) {
      // Los usuarios activos pueden registrar notas, pero y todos los cargos reorganizan (HU-12 CA-04).
      if (!operation.nota || operation.expected) throw new PalletOperationError('Tu cargo no tiene permiso para reorganizar la cámara.', 403);
    }
    if (operation.kind === 'layout' && !canManagePallets(actor.tipoUsuario.nombreTipo)) {
      throw new PalletOperationError('Tu cargo no tiene permiso para reorganizar la cámara.', 403);
    }
    const warehouse = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } });
    if (!warehouse) throw new PalletOperationError('No se encontró la cámara principal.', 404);
    const include = { posicion: true, pallet: { include: { tipoEnvase: true } } } as const;
    const ids = operation.kind === 'dispatch' ? [operation.id] : operation.kind === 'dispatch-many' ? operation.ids : null;
    const selectedIds = new Set(ids);
    let entries = await tx.palletPosicion.findMany({
      where: { posicion: { idBodega: warehouse.idBodega }, ...(ids ? { idPallet: { in: ids } } : {}) }, include,
    });
    const emptied = entries.filter(e => selectedIds.has(e.idPallet) && (operation.kind !== 'dispatch' || (operation.cantidad ?? e.cantidad) >= e.cantidad));
    const affectedCells = emptied.map(e => ({ fila: e.posicion.fila, columna: e.posicion.columna }));
    // Un despacho parcial no cambia posiciones; uno completo solo compacta sus celdas.
    if (ids && affectedCells.length) entries = await tx.palletPosicion.findMany({
      where: { posicion: { idBodega: warehouse.idBodega, OR: affectedCells } }, include,
    });
    const positions = !ids || affectedCells.length ? await tx.posicion.findMany({ where: { idBodega: warehouse.idBodega, ...(ids ? { OR: affectedCells } : {}) } }) : [];
    const positionByLevel = new Map(positions.map(p => [`${p.fila}:${p.columna}:${p.nivel}`, p]));
    const levelsByCell = new Map<string, number>();
    for (const p of positions) { const key = `${p.fila}:${p.columna}`; levelsByCell.set(key, (levelsByCell.get(key) ?? 0) + 1); }
    // Algunos pallets antiguos conservan una relación pallet_posicion aun después
    // de salir de cámara. No ocupan espacio ni deben desplazar otros niveles.
    let items = entries.filter(e => e.pallet.estado === 'EN_CAMARA').map(e => ({ id: e.idPallet, posicion: { row: 'ABCD'.indexOf(e.posicion.fila), col: Number(e.posicion.columna) - 1, nivel: e.posicion.nivel }, entry: e }));
    const byId = new Map(items.map(p => [p.id, p]));
    if (operation.kind !== 'dispatch' && operation.kind !== 'dispatch-many' && operation.expected) {
      if (items.length !== operation.expected.length || operation.expected.some(e => !byId.has(e.id) || !same(byId.get(e.id)!.posicion, e.posicion))) {
        throw new PalletOperationError('La cámara cambió mientras reorganizabas. Recarga la página y vuelve a intentarlo.');
      }
    }
    const compact = (location: Location) => {
      items.filter(p => cell(p.posicion, location)).sort((a, b) => a.posicion.nivel - b.posicion.nivel)
        .forEach((p, i) => { p.posicion = { ...p.posicion, nivel: i + 1 }; });
    };
    const levelsAt = (location: Location) => {
      const dbLevels = levelsByCell.get(`${'ABCD'[location.row]}:${location.col + 1}`) ?? 0;
      return location.row === 3 && location.col === 3 ? Math.min(dbLevels, 2) : dbLevels;
    };
    const isCan = (item: typeof items[number]) => mapEnvaseToFrontend(item.entry.pallet.tipoEnvase.nombreEnvase) === 'Lata';
    const isPetainer = (item: typeof items[number]) =>
      mapEnvaseToFrontend(item.entry.pallet.tipoEnvase.nombreEnvase) === 'Petainer' ||
      /petainer/i.test(item.entry.pallet.tipoEnvase.nombreEnvase);
    const now = new Date();
    let dispatchSummary: { cantidadDespachada: number; saldo: number } | undefined;
    if (operation.kind === 'dispatch' || operation.kind === 'dispatch-many') {
      if (!ids!.length || selectedIds.size !== ids!.length || ids!.some(id => byId.get(id)?.entry.pallet.estado !== 'EN_CAMARA')) {
        throw new PalletOperationError('Uno de los pallets seleccionados ya salió o no está en cámara. Actualiza la lista. No se despachó ningún pallet.');
      }
      for (const id of ids!) {
        const item = byId.get(id);
        if (!item || item.entry.pallet.estado !== 'EN_CAMARA') throw new PalletOperationError('El pallet ya salió o no está en la cámara. Actualiza la lista.');
        const disponible = item.entry.cantidad;
        const cantidad = operation.kind === 'dispatch' ? operation.cantidad ?? disponible : disponible;
        if (!Number.isInteger(cantidad) || cantidad <= 0 || cantidad > disponible) {
          throw new PalletOperationError('La cantidad debe ser un entero mayor que cero y no superar el saldo disponible.', 400);
        }
        const saldo = disponible - cantidad;
        // Cantidad, estado, ubicación y movimiento se confirman juntos.
        if (saldo > 0) {
          await tx.pallet.update({ where: { idPallet: item.id }, data: { cantidadProductos: saldo } });
          await tx.palletPosicion.update({ where: { idPallet: item.id }, data: { cantidad: saldo } });
        } else {
          await tx.pallet.update({ where: { idPallet: item.id }, data: { estado: 'EN_CAMION' } });
          await tx.palletPosicion.delete({ where: { idPallet: item.id } });
          items = items.filter(p => p.id !== item.id);
          compact(item.posicion);
        }
        await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: item.id, idPosicionOrigen: item.entry.idPosicion, fechaMovimiento: now, cantidad, destino: operation.destino } });
        if (operation.kind === 'dispatch') dispatchSummary = { cantidadDespachada: cantidad, saldo };
      }
    } else if (operation.kind === 'layout') {
      // Se valida la distribución final: el orden en que se movieron los pallets no importa.
      const touched: Location[] = [];
      for (const move of operation.moves) {
        const item = items.find(p => p.id === move.id);
        if (!item) throw new PalletOperationError('Uno de los pallets ya no está disponible en la cámara.');
        if (!zoneAccepts(move.posicion, isCan(item))) throw new PalletOperationError('El envase no corresponde a esa zona.', 400);
        touched.push(item.posicion, move.posicion);
        item.posicion = { ...move.posicion };
      }
      for (const location of touched) {
        const stack = items.filter(p => cell(p.posicion, location));
        const target = code(location);
        if (!stack.length) continue;
        const levels = levelsAt(location);
        if (!levels) throw new PalletOperationError(`La posición ${target} no está configurada en la cámara.`, 400);
        if (stack.length > levels) throw new PalletOperationError(`La posición ${target} está llena (${stack.length}/${levels} niveles).`, 400);
        if (stack.length > 1 && stack.some(isCan)) throw new PalletOperationError(`La posición ${target} no permite apilar ese envase.`, 400);
        if (new Set(stack.map(p => p.posicion.nivel)).size !== stack.length) throw new PalletOperationError(`Dos pallets quedaron en el mismo nivel de ${target}.`, 400);
        compact(location);
        const petainers = stack.filter(isPetainer);
        if (petainers.length > 1 || (petainers.length === 1 && petainers[0].posicion.nivel !== stack.length)) {
          throw new PalletOperationError(`Un Petainer no puede llevar pallets encima en ${target}; debe ir siempre en el nivel superior.`, 400);
        }
      }
    } else {
      for (const move of operation.moves) {
        const item = byId.get(move.id);
        if (!item || item.entry.pallet.estado !== 'EN_CAMARA') throw new PalletOperationError('Uno de los pallets ya no está disponible en la cámara.');
        if (same(item.posicion, move.posicion)) continue;
        if (!canManagePallets(actor.tipoUsuario.nombreTipo)) throw new PalletOperationError('Tu cargo no tiene permiso para reorganizar la cámara.', 403);
        const { nivel } = move.posicion;
        const lata = isCan(item);
        if (!zoneAccepts(move.posicion, lata)) throw new PalletOperationError('El envase no corresponde a esa zona.', 400);
        const source = item.posicion;
        items = items.filter(p => p.id !== item.id);
        compact(source);
        const stack = items.filter(p => cell(p.posicion, move.posicion));
        const configuredLevels = levelsAt(move.posicion);
        const target = code(move.posicion);
        if (!configuredLevels) throw new PalletOperationError(`La posición ${target} no está configurada en la cámara.`, 400);
        if (stack.length >= configuredLevels) throw new PalletOperationError(`La posición ${target} está llena (${stack.length}/${configuredLevels} niveles).`, 400);
        if ((lata && stack.length > 0) || stack.some(isCan)) {
          throw new PalletOperationError(`La posición ${target} no permite apilar ese envase.`, 400);
        }
        if (stack.some(isPetainer)) {
          throw new PalletOperationError(`Un Petainer no puede llevar pallets encima en ${target}.`, 400);
        }
        if (isPetainer(item) && nivel <= stack.length) {
          throw new PalletOperationError(`Un Petainer debe ir siempre en el nivel superior de ${target}.`, 400);
        }
        if (nivel > stack.length + 1) throw new PalletOperationError(`El nivel ${nivel} no está disponible en la posición ${target}.`, 400);
        stack.filter(p => p.posicion.nivel >= nivel).forEach(p => { p.posicion = { ...p.posicion, nivel: p.posicion.nivel + 1 }; });
        item.posicion = { ...move.posicion }; items.push(item);
      }
    }
    for (const item of items) {
      if ('ABCD'[item.posicion.row] === item.entry.posicion.fila && String(item.posicion.col + 1) === item.entry.posicion.columna && item.posicion.nivel === item.entry.posicion.nivel) continue;
      const position = positionByLevel.get(`${'ABCD'[item.posicion.row]}:${item.posicion.col + 1}:${item.posicion.nivel}`);
      if (!position) throw new PalletOperationError('El nivel de destino no está configurado en la cámara.', 400);
      if (position.idPosicion === item.entry.idPosicion) continue;
      await tx.palletPosicion.update({ where: { idPallet: item.id }, data: { idPosicion: position.idPosicion } });
      await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: item.id, idPosicionOrigen: item.entry.idPosicion, idPosicionDestino: position.idPosicion, fechaMovimiento: now, cantidad: item.entry.cantidad } });
    }
    if (operation.kind === 'move' && operation.nota?.trim()) {
      for (const id of new Set(operation.moves.map(m => m.id))) {
        await tx.notaCalidad.create({ data: { idPallet: id, idUsuario: actorId, fecha: now, contenido: operation.nota.trim() } });
      }
    }
    if (operation.kind === 'layout' && operation.excepcionesFifo?.length && tx.auditoria) {
      for (const exc of operation.excepcionesFifo) {
        await registrarAuditoria(tx, {
          idUsuario: actorId,
          idEntidad: exc.idPallet,
          entidad: 'pallet',
          accion: 'MOVER_FUERA_FIFO',
          fechaHora: now,
          motivo: 'Mover de todos modos (advertencia FIFO/FEFO)',
          detalleExtra: {
            lote: exc.lote,
            destino: exc.destino,
            fechaVencimiento: exc.fechaVencimiento ?? null,
            palletsBloqueados: exc.palletsBloqueados,
          },
        });
      }
    }
    return { guardado: true, ...dispatchSummary };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
}

export async function listarNotasCalidad(idPallet: number) {
  const pallet = await prisma.pallet.findUnique({
    where: { idPallet }, select: { notasCalidad: { select: { contenido: true }, orderBy: [{ fecha: 'desc' }, { idNota: 'desc' }] } },
  });
  if (!pallet) throw new PalletOperationError('El pallet ya no existe.', 404);
  return pallet.notasCalidad.map(nota => nota.contenido);
}

// Las notas pertenecen al pallet, aunque haya salido de la cámara.
export async function agregarNotaCalidad(actorId: number, idPallet: number, nota: string, client = prisma) {
  return client.$transaction(async tx => {
    const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId } });
    if (!actor?.estado) throw new PalletOperationError('La cuenta no está activa.', 403);
    const pallet = await tx.pallet.findUnique({ where: { idPallet }, select: { idPallet: true } });
    if (!pallet) throw new PalletOperationError('El pallet ya no existe.', 404);
    await tx.notaCalidad.create({ data: { idPallet, idUsuario: actorId, fecha: new Date(), contenido: nota.trim() } });
    return { guardado: true };
  });
}
