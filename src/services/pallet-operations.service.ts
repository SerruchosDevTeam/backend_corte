import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { isPlantChief } from './user-state.service';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { maxNivelesTorre, zonaValida } from './camara-reglas.service';
import { getParametros } from './config.service';

export class PalletOperationError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export interface Location { row: number; col: number; nivel: number }
export interface Move { id: number; posicion: Location }
const same = (a: Location, b: Location) => a.row === b.row && a.col === b.col && a.nivel === b.nivel;
const cell = (a: Location, b: Location) => a.row === b.row && a.col === b.col;

export async function palletOperation(actorId: number, operation:
  | { kind: 'dispatch'; id: number; destino: string }
  | { kind: 'dispatch-many'; ids: number[]; destino: string }
  | { kind: 'move'; moves: Move[]; expected?: Move[]; nota?: string }, client = prisma) {
  return client.$transaction(async tx => {
    const actor = await tx.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
    if (!actor?.estado) throw new PalletOperationError('La cuenta no está activa.', 403);
    if (operation.kind === 'move' && operation.moves.length && !isPlantChief(actor.tipoUsuario.nombreTipo)) {
      // Los usuarios activos pueden registrar notas, pero solo el jefe reorganiza.
      if (!operation.nota || operation.expected) throw new PalletOperationError('Solo el jefe de planta puede reorganizar la cámara.', 403);
    }
    const warehouse = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } });
    if (!warehouse) throw new PalletOperationError('No se encontró la cámara principal.', 404);
    const positions = await tx.posicion.findMany({ where: { idBodega: warehouse.idBodega } });
    const entries = await tx.palletPosicion.findMany({
      where: { posicion: { idBodega: warehouse.idBodega } },
      include: { posicion: true, pallet: { include: { tipoEnvase: true } } },
    });
    let items = entries.map(e => ({ id: e.idPallet, posicion: { row: 'ABCD'.indexOf(e.posicion.fila), col: Number(e.posicion.columna) - 1, nivel: e.posicion.nivel }, entry: e }));
    if (operation.kind === 'move' && operation.expected) {
      if (items.length !== operation.expected.length || operation.expected.some(e => !items.some(p => p.id === e.id && same(p.posicion, e.posicion)))) {
        throw new PalletOperationError('La cámara cambió mientras reorganizabas. Recarga la página y vuelve a intentarlo.');
      }
    }
    const compact = (location: Location) => {
      items.filter(p => cell(p.posicion, location)).sort((a, b) => a.posicion.nivel - b.posicion.nivel)
        .forEach((p, i) => { p.posicion = { ...p.posicion, nivel: i + 1 }; });
    };
    const now = new Date();
    const { maxNivelesTorre: maxConfigurado } = await getParametros(tx);
    if (operation.kind === 'dispatch' || operation.kind === 'dispatch-many') {
      const ids = operation.kind === 'dispatch' ? [operation.id] : operation.ids;
      if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !items.some(p => p.id === id && p.entry.pallet.estado === 'EN_CAMARA'))) {
        throw new PalletOperationError('Uno de los pallets seleccionados ya salió o no está en cámara. Actualiza la lista. No se despachó ningún pallet.');
      }
      for (const id of ids) {
        const item = items.find(p => p.id === id);
        if (!item || item.entry.pallet.estado !== 'EN_CAMARA') throw new PalletOperationError('El pallet ya salió o no está en la cámara. Actualiza la lista.');
        // Estado, liberación de espacio y registro se confirman juntos.
        await tx.pallet.update({ where: { idPallet: item.id }, data: { estado: 'EN_CAMION' } });
        await tx.palletPosicion.delete({ where: { idPallet: item.id } });
        await tx.movimiento.create({ data: { idUsuario: actorId, idPallet: item.id, idPosicionOrigen: item.entry.idPosicion, fechaMovimiento: now, cantidad: item.entry.cantidad, destino: operation.destino } });
        items = items.filter(p => p.id !== item.id);
        compact(item.posicion);
      }
    } else {
      for (const move of operation.moves) {
        const item = items.find(p => p.id === move.id);
        if (!item || item.entry.pallet.estado !== 'EN_CAMARA') throw new PalletOperationError('Uno de los pallets ya no está disponible en la cámara.');
        if (same(item.posicion, move.posicion)) continue;
        if (!isPlantChief(actor.tipoUsuario.nombreTipo)) throw new PalletOperationError('Solo el jefe de planta puede reorganizar la cámara.', 403);
        const { row, col, nivel } = move.posicion;
        const lata = mapEnvaseToFrontend(item.entry.pallet.tipoEnvase.nombreEnvase) === 'Lata';
        if (!zonaValida(row, col, lata)) throw new PalletOperationError('El envase no corresponde a esa zona.', 400);
        const source = item.posicion;
        items = items.filter(p => p.id !== item.id);
        compact(source);
        const stack = items.filter(p => cell(p.posicion, move.posicion));
        const configuredLevels = positions.filter(p => p.fila === 'ABCD'[row] && p.columna === String(col + 1)).length;
        const maxLevels = maxNivelesTorre(row, col, maxConfigurado);
        if (stack.length >= Math.min(configuredLevels, maxLevels) || (lata && stack.length > 0) || stack.some(p => mapEnvaseToFrontend(p.entry.pallet.tipoEnvase.nombreEnvase) === 'Lata') || nivel > stack.length + 1) {
          throw new PalletOperationError('La posición está llena o no permite ese apilado.', 400);
        }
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
    return { guardado: true };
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
