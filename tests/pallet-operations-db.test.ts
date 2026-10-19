import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { palletOperation } from '../src/services/pallet-operations.service';

// RUN_DB_TESTS=1 node --import tsx --test tests/pallet-operations-db.test.ts
// Las escrituras temporales se revierten incluso si una comprobación falla.
test('MySQL: reorganizar y despachar sin conservar datos de prueba', { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
  const rollback = new Error('ROLLBACK_VERIFICACION');
  let temporaryId: number | undefined;
  try {
    try {
      await prisma.$transaction(async tx => {
        const actor = await tx.usuario.findFirst({ where: { estado: true, tipoUsuario: { nombreTipo: 'Jefe de Planta' } } });
        const warehouse = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' } });
        const lote = await tx.lote.findFirst();
        const envase = await tx.tipoEnvase.findFirst({ where: { nombreEnvase: { contains: 'Barril' } } });
        assert.ok(actor && warehouse && lote && envase, 'Se requieren datos de desarrollo.');
        const positions = await tx.posicion.findMany({ where: { idBodega: warehouse.idBodega } });
        const entries = await tx.palletPosicion.findMany({ where: { posicion: { idBodega: warehouse.idBodega } }, include: { posicion: true, pallet: { include: { tipoEnvase: true } } } });
        const candidates = positions.filter(p => p.nivel === 1 && ['A', 'B', 'C'].includes(p.fila) && Number(p.columna) >= 4)
          .map(p => ({ p, stack: entries.filter(e => e.posicion.fila === p.fila && e.posicion.columna === p.columna) }))
          .filter(({ p, stack }) => stack.length < positions.filter(other => other.fila === p.fila && other.columna === p.columna).length && stack.every(e => !e.pallet.tipoEnvase.nombreEnvase.toLowerCase().includes('lata')));
        assert.ok(candidates.length >= 2, 'Se necesitan dos torres con espacio libre.');
        const [source, target] = candidates;
        const sourcePosition = positions.find(p => p.fila === source.p.fila && p.columna === source.p.columna && p.nivel === source.stack.length + 1)!;
        const pallet = await tx.pallet.create({ data: { idLote: lote.idLote, idEnvase: envase.idEnvase, cantidadProductos: 10, estado: 'EN_CAMARA', fechaCreacion: new Date(), fechaIngreso: new Date(), fechaVencimiento: new Date(), posicionActual: { create: { idPosicion: sourcePosition.idPosicion, cantidad: 10, fechaIngreso: new Date() } } } });
        temporaryId = pallet.idPallet;
        const client = { $transaction: (callback: any) => callback(tx) } as typeof prisma;
        await palletOperation(actor.idUsuario, { kind: 'dispatch', id: pallet.idPallet, destino: 'QA parcial', cantidad: 4 }, client);
        const remaining = await tx.pallet.findUnique({ where: { idPallet: pallet.idPallet }, include: { posicionActual: true } });
        assert.equal(remaining!.cantidadProductos, 6);
        assert.equal(remaining!.estado, 'EN_CAMARA');
        assert.equal(remaining!.posicionActual!.cantidad, 6);
        assert.equal(remaining!.posicionActual!.idPosicion, sourcePosition.idPosicion);
        for (const cantidad of [7, 0]) await assert.rejects(palletOperation(actor.idUsuario, { kind: 'dispatch', id: pallet.idPallet, destino: 'QA', cantidad }, client), /saldo disponible/);
        assert.equal(await tx.movimiento.count({ where: { idPallet: pallet.idPallet } }), 1);
        await palletOperation(actor.idUsuario, { kind: 'move', moves: [{ id: pallet.idPallet, posicion: { row: 'ABC'.indexOf(target.p.fila), col: Number(target.p.columna) - 1, nivel: 1 } }] }, client);
        assert.equal((await tx.palletPosicion.findUnique({ where: { idPallet: pallet.idPallet } }))!.idPosicion, target.p.idPosicion);
        await palletOperation(actor.idUsuario, { kind: 'dispatch', id: pallet.idPallet, destino: 'Verificación temporal' }, client);
        assert.equal((await tx.pallet.findUnique({ where: { idPallet: pallet.idPallet } }))!.estado, 'EN_CAMION');
        assert.equal(await tx.palletPosicion.findUnique({ where: { idPallet: pallet.idPallet } }), null);
        assert.equal(await tx.movimiento.count({ where: { idPallet: pallet.idPallet } }), 3);
        const salidas = await tx.movimiento.findMany({ where: { idPallet: pallet.idPallet, destino: { not: null } }, orderBy: { idMovimiento: 'asc' } });
        assert.deepEqual(salidas.map(m => m.cantidad), [4, 6]);
        for (const entry of target.stack) assert.equal((await tx.palletPosicion.findUnique({ where: { idPallet: entry.idPallet } }))!.idPosicion, entry.idPosicion);
        throw rollback;
      }, { timeout: 20000 });
    } catch (error) { if (error !== rollback) throw error; }
    assert.ok(temporaryId);
    assert.equal(await prisma.pallet.findUnique({ where: { idPallet: temporaryId } }), null);
  } finally { await prisma.$disconnect(); }
});
