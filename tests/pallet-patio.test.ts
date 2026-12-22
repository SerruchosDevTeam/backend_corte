import assert from 'node:assert/strict';
import { test } from 'node:test';
import { devolverAPatio, eliminarPalletPatio } from '../src/services/pallet-patio.service';

test('HU-12: las acciones de Patio rechazan cuentas sin permisos antes de modificar pallets', async () => {
  let reads = 0;
  const actor = { estado: true, tipoUsuario: { nombreTipo: 'Ayudante' } };
  const client = { $transaction: async (fn: any) => fn({
    usuario: { findUnique: async () => actor },
    pallet: { findUnique: async () => { reads++; } },
  }) } as any;
  await assert.rejects(eliminarPalletPatio(1, 10, client), (e: any) => e.status === 403);
  actor.estado = false;
  await assert.rejects(eliminarPalletPatio(1, 10, client), (e: any) => e.status === 403);
  assert.equal(reads, 0);
});

test('eliminar en Patio conserva el pallet y registra la baja, auditoría y posición de origen juntas', async () => {
  const writes: Record<string, any> = {};
  const tx = {
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } }) },
    pallet: {
      findUnique: async () => ({ estado: 'PATIO', cantidadProductos: 32,
        lote: { codigoLote: '26-667', tipoCerveza: { nombreCerveza: 'Stout' } },
        tipoEnvase: { nombreEnvase: 'Barril' },
        posicionActual: { idPosicion: 8, cantidad: 32, posicion: { bodega: { tipo: 'PATIO', nombre: 'Patio' } } },
      }),
      update: async (args: any) => { writes.pallet = args; },
    },
    movimiento: { create: async ({ data }: any) => { writes.movimiento = data; } },
    auditoria: { create: async ({ data }: any) => { writes.auditoria = data; } },
    palletPosicion: { delete: async (args: any) => { writes.posicionLiberada = args; } },
  };
  const result = await eliminarPalletPatio(7, 145, { $transaction: async (fn: any) => fn(tx) } as any);
  assert.equal(result.estado, 'ELIMINADO');
  assert.deepEqual(writes.pallet, { where: { idPallet: 145 }, data: { estado: 'ELIMINADO' } });
  assert.deepEqual(writes.posicionLiberada, { where: { idPallet: 145 } });
  assert.equal(writes.movimiento.idPallet, 145);
  assert.equal(writes.movimiento.idUsuario, 7);
  assert.equal(writes.movimiento.idPosicionOrigen, 8);
  assert.equal(writes.movimiento.idPosicionDestino, null);
  assert.equal(writes.movimiento.cantidad, 32);
  assert.equal(writes.movimiento.destino, 'Eliminado de Patio');
  assert.equal(writes.movimiento.fechaMovimiento, writes.auditoria.fechaHora);
  assert.equal(writes.auditoria.accion, 'ELIMINAR');
});

test('HU-18 CA-04b: devolver a Patio exige permiso de Encargado de calidad o Jefe de Planta', async () => {
  let reads = 0;
  for (const role of ['Ayudante', 'Personal de reparto']) {
    const client = { $transaction: async (fn: any) => fn({
      usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: role } }) },
      pallet: { findUnique: async () => { reads++; } },
    }) } as any;
    await assert.rejects(devolverAPatio(2, 10, client), (e: any) => e.status === 403);
  }
  assert.equal(reads, 0);
});

test('HU-18 CA-04b: devolver a Patio mueve el pallet, compacta la torre y registra movimiento + auditoría', async () => {
  const movimientos: any[] = [];
  const posicionesActualizadas: any[] = [];
  let palletActualizado: any;
  let auditoriaCreada: any;
  const tx = {
    usuario: { findUnique: async () => ({ estado: true, tipoUsuario: { nombreTipo: 'Encargado de calidad' } }) },
    pallet: {
      findUnique: async () => ({
        idPallet: 50, estado: 'EN_CAMARA', cantidadProductos: 16,
        lote: { codigoLote: '26-005', tipoCerveza: { nombreCerveza: 'Lager' } },
        tipoEnvase: { nombreEnvase: 'Barril Euro' },
        posicionActual: {
          idPosicion: 101, cantidad: 16,
          posicion: { idBodega: 1, fila: 'A', columna: '5', nivel: 1, bodega: { tipo: 'CAMARA_FRIO_1', nombre: 'Bodega 1' } },
        },
      }),
      update: async (args: any) => { palletActualizado = args; },
    },
    bodega: { findFirst: async () => ({ idBodega: 3, nombre: 'El Patio', tipo: 'PATIO' }) },
    posicion: {
      upsert: async () => ({ idPosicion: 900, idBodega: 3, fila: 'P', columna: '1', nivel: 1 }),
      findMany: async () => [
        { idPosicion: 101, nivel: 1 },
        { idPosicion: 102, nivel: 2 },
        { idPosicion: 103, nivel: 3 },
      ],
    },
    palletPosicion: {
      update: async (args: any) => { posicionesActualizadas.push(args); },
      findMany: async () => [
        { idPallet: 51, idPosicion: 102, cantidad: 16, posicion: { nivel: 2 } },
        { idPallet: 52, idPosicion: 103, cantidad: 14, posicion: { nivel: 3 } },
      ],
    },
    movimiento: { create: async ({ data }: any) => { movimientos.push(data); } },
    auditoria: { create: async ({ data }: any) => { auditoriaCreada = data; } },
  };

  const result = await devolverAPatio(3, 50, { $transaction: async (fn: any) => fn(tx) } as any);
  assert.deepEqual(result, { guardado: true, estado: 'PATIO' });
  assert.deepEqual(palletActualizado, { where: { idPallet: 50 }, data: { estado: 'PATIO', version: { increment: 1 } } });
  // Pallet 50 va a Patio (900), y 51/52 bajan de nivel 2→1 (101) y 3→2 (102)
  assert.equal(posicionesActualizadas.length, 3);
  assert.equal(posicionesActualizadas[0].where.idPallet, 50);
  assert.equal(posicionesActualizadas[0].data.idPosicion, 900);
  assert.equal(posicionesActualizadas[1].where.idPallet, 51);
  assert.equal(posicionesActualizadas[1].data.idPosicion, 101);
  assert.equal(posicionesActualizadas[2].where.idPallet, 52);
  assert.equal(posicionesActualizadas[2].data.idPosicion, 102);
  // 1 movimiento a Patio + 2 movimientos de compactación
  assert.equal(movimientos.length, 3);
  assert.equal(movimientos[0].destino, 'Patio');
  assert.equal(movimientos[0].idPosicionOrigen, 101);
  assert.equal(movimientos[0].idPosicionDestino, 900);
  assert.equal(auditoriaCreada.accion, 'DEVOLVER_PATIO');
  const detalle = JSON.parse(auditoriaCreada.detalle);
  assert.equal(detalle.posicionOrigen, 'A5 · Nivel 1');
  assert.equal(detalle.estadoAnterior, 'EN_CAMARA');
  assert.equal(detalle.estadoNuevo, 'PATIO');
});
