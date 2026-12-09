import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { eliminarPalletPatio } from '../src/services/pallet-patio.service';
import { getCompleteInventory, getWarehousePalletDetail } from '../src/services/warehouse-inventory.service';
import { getTrazabilidadPallet, listActividad } from '../src/services/actividad.service';

test('HU-09 MySQL: eliminar conserva pallet, notas, alertas y movimientos; rollback total', { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
  const rollback = new Error('ROLLBACK_PATIO_HU09');
  let idPallet: number | undefined;
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const actor = await tx.usuario.findFirst({ where: { estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } } });
      const cerveza = await tx.tipoCerveza.findFirst({ where: { activo: true } });
      const envase = await tx.tipoEnvase.findFirst({ where: { activo: true, nombreEnvase: { contains: 'Barril' } } });
      const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
      assert.ok(actor && cerveza && envase && patio);
      const lote = await tx.lote.create({ data: { codigoLote: `QA-PATIO-HU09-${Date.now()}`, idCerveza: cerveza.idCerveza, fechaProducida: new Date('2026-01-01') } });
      const posicion = await tx.posicion.upsert({
        where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
        create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 }, update: {},
      });
      const pallet = await tx.pallet.create({ data: { idLote: lote.idLote, idEnvase: envase.idEnvase,
        cantidadProductos: 10, estado: 'PATIO', fechaCreacion: new Date('2026-01-01'),
        fechaIngreso: new Date('2026-01-02'), fechaVencimiento: new Date('2027-01-01'),
      } });
      idPallet = pallet.idPallet;
      await tx.palletPosicion.create({ data: { idPallet, idPosicion: posicion.idPosicion, cantidad: 10, fechaIngreso: pallet.fechaIngreso } });
      const nota = await tx.notaCalidad.create({ data: { idPallet, idUsuario: actor.idUsuario, fecha: new Date(), contenido: 'Nota conservada' } });
      const alerta = await tx.alerta.create({ data: { idPallet, tipoAlerta: 'QA', mensaje: 'Alerta conservada', fechaCreacion: new Date() } });
      await tx.movimiento.create({ data: { idUsuario: actor.idUsuario, idPallet, idPosicionDestino: posicion.idPosicion, fechaMovimiento: new Date(), cantidad: 10 } });
      const client = { $transaction: (fn: any) => fn(tx) } as any;
      await eliminarPalletPatio(actor.idUsuario, idPallet, client);
      assert.equal((await tx.pallet.findUniqueOrThrow({ where: { idPallet } })).estado, 'ELIMINADO');
      assert.equal(await tx.palletPosicion.findUnique({ where: { idPallet } }), null);
      assert.deepEqual(await tx.notaCalidad.findUnique({ where: { idNota: nota.idNota } }), nota);
      assert.deepEqual(await tx.alerta.findUnique({ where: { idAlerta: alerta.idAlerta } }), alerta);
      assert.ok(await tx.lote.findUnique({ where: { idLote: lote.idLote } }));
      const movimientos = await tx.movimiento.findMany({ where: { idPallet } });
      assert.equal(movimientos.length, 2);
      assert.ok(movimientos.some(m => m.destino === 'Eliminado de Patio' && m.idPosicionOrigen === posicion.idPosicion && m.cantidad === 10));
      assert.equal(await tx.auditoria.count({ where: { idEntidad: idPallet, entidad: 'pallet', accion: 'ELIMINAR' } }), 1);
      const inventory = await getCompleteInventory(actor.idUsuario, tx as any);
      assert.equal(inventory.rows.some(p => p.id === idPallet), false);
      await assert.rejects(getWarehousePalletDetail(actor.idUsuario, idPallet, 'PATIO', tx as any), (e: any) => e.status === 404);
      const actividad = await listActividad(tx as any);
      assert.equal(actividad.filter(e => e.lote === lote.codigoLote && e.tipo === 'Eliminación').length, 1);
      const trazabilidad = await getTrazabilidadPallet(idPallet, tx as any);
      assert.equal(trazabilidad?.movimientos.filter(e => e.tipo === 'Eliminación').length, 1);
      // CA-12: un pallet ELIMINADO no aparece en «Pallets del lote».
      assert.equal(trazabilidad?.palletsLote.some(p => p.id === String(idPallet)), false);
      await assert.rejects(eliminarPalletPatio(actor.idUsuario, idPallet, client), (e: any) => e.status === 409);
      assert.equal(await tx.movimiento.count({ where: { idPallet } }), 2);
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
    if (idPallet !== undefined) assert.equal(await prisma.pallet.findUnique({ where: { idPallet } }), null);
  } finally { await prisma.$disconnect(); }
});
