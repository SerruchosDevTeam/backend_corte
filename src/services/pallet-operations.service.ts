import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { canManagePallets } from './pallet-permissions.service';
import { mapEnvaseToFrontend } from '../lib/mappers';

export class PalletOperationError extends Error {
  constructor(message: string, public status = 409) { super(message); }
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

export async function palletOperation(actorId: number, operation:
  | { kind: 'dispatch'; id: number; destino: string; cantidad?: number }
  | { kind: 'dispatch-many'; ids: number[]; destino: string }
  | { kind: 'move'; moves: Move[]; expected?: Move[]; nota?: string }
  | { kind: 'layout'; moves: Move[]; expected: Move[] }, client = prisma) {
  return client.$transaction(async tx => {
    const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
    if (!actor?.estado) throw new PalletOperationError('La cuenta no está activa.', 403);
    if (operation.kind === 'move' && operation.moves.length && !canManagePallets(actor.tipoUsuario.nombreTipo)) {
      // Los usuarios activos pueden registrar notas, pero solo Jefe de planta y Calidad reorganizan.
      if (!operation.nota || operation.expected) throw new PalletOperationError('Solo Jefe de planta y Calidad pueden reorganizar la cámara.', 403);
    }
    if (operation.kind === 'layout' && !canManagePallets(actor.tipoUsuario.nombreTipo)) {
      throw new PalletOperationError('Solo Jefe de planta y Calidad pueden reorganizar la cámara.', 403);
    }
    const warehouse = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } });
    if (!warehouse) throw new PalletOperationError('No se encontró la cámara principal.', 404);
    const positions = await tx.posicion.findMany({ where: { idBodega: warehouse.idBodega } });
    const entries = await tx.palletPosicion.findMany({
      where: { posicion: { idBodega: warehouse.idBodega } },
      include: { posicion: true, pallet: { include: { tipoEnvase: true } } },
    });
    // Algunos pallets antiguos conservan una relación pallet_posicion aun después
    // de salir de cámara. No ocupan espacio ni deben desplazar otros niveles.
    let items = entries.filter(e => e.pallet.estado === 'EN_CAMARA')
      .map(e => ({ id: e.idPallet, posicion: { row: 'ABCD'.indexOf(e.posicion.fila), col: Number(e.posicion.columna) - 1, nivel: e.posicion.nivel }, entry: e }));
    if (operation.kind !== 'dispatch' && operation.kind !== 'dispatch-many' && operation.expected) {
      if (items.length !== operation.expected.length || operation.expected.some(e => !items.some(p => p.id === e.id && same(p.posicion, e.posicion)))) {
        throw new PalletOperationError('La cámara cambió mientras reorganizabas. Recarga la página y vuelve a intentarlo.');
      }
    }
    const compact = (location: Location) => {
      items.filter(p => cell(p.posicion, location)).sort((a, b) => a.posicion.nivel - b.posicion.nivel)
        .forEach((p, i) => { p.posicion = { ...p.posicion, nivel: i + 1 }; });
    };
    const levelsAt = (location: Location) => positions.filter(p => p.fila === 'ABCD'[location.row] && p.columna === String(location.col + 1)).length;
    const isCan = (item: typeof items[number]) => mapEnvaseToFrontend(item.entry.pallet.tipoEnvase.nombreEnvase) === 'Lata';
    const now = new Date();
    let dispatchSummary: { cantidadDespachada: number; saldo: number } | undefined;
    if (operation.kind === 'dispatch' || operation.kind === 'dispatch-many') {
      const ids = operation.kind === 'dispatch' ? [operation.id] : operation.ids;
      if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !items.some(p => p.id === id && p.entry.pallet.estado === 'EN_CAMARA'))) {
        throw new PalletOperationError('Uno de los pallets seleccionados ya salió o no está en cámara. Actualiza la lista. No se despachó ningún pallet.');
      }
      for (const id of ids) {
        const item = items.find(p => p.id === id);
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
      }
    } else {
      for (const move of operation.moves) {
        const item = items.find(p => p.id === move.id);
        if (!item || item.entry.pallet.estado !== 'EN_CAMARA') throw new PalletOperationError('Uno de los pallets ya no está disponible en la cámara.');
        if (same(item.posicion, move.posicion)) continue;
        if (!canManagePallets(actor.tipoUsuario.nombreTipo)) throw new PalletOperationError('Solo Jefe de planta y Calidad pueden reorganizar la cámara.', 403);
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
        if (nivel > stack.length + 1) throw new PalletOperationError(`El nivel ${nivel} no está disponible en la posición ${target}.`, 400);
        stack.filter(p => p.posicion.nivel >= nivel).forEach(p => { p.posicion = { ...p.posicion, nivel: p.posicion.nivel + 1 }; });
        item.posicion = { ...move.posicion }; items.push(item);
      }
    }
    for (const item of items) {
      const position = positions.find(p => p.fila === 'ABCD'[item.posicion.row] && p.columna === String(item.posicion.col + 1) && p.nivel === item.posicion.nivel);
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
    return { guardado: true, ...dispatchSummary };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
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
