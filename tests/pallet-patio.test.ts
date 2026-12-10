import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eliminarPalletPatio } from '../src/services/pallet-patio.service';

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
