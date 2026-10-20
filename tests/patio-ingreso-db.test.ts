import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import { createPatioIngreso } from '../src/services/patio-ingreso.service';

// RUN_DB_TESTS=1 node --import tsx --test tests/patio-ingreso-db.test.ts
test('MySQL: cinco pallets de Patio se guardan juntos y la prueba revierte sus escrituras',
  { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
    const rollback = new Error('ROLLBACK_VERIFICACION');
    const codigoLote = `QA-PATIO-${Date.now()}`;
    try {
      await assert.rejects(prisma.$transaction(async tx => {
        const [actor, cerveza, envases] = await Promise.all([
          tx.usuario.findFirst({ where: { estado: true } }),
          tx.tipoCerveza.findFirst({ where: { activo: true } }),
          tx.tipoEnvase.findMany({ where: { activo: true } }),
        ]);
        assert.ok(actor && cerveza && envases.some(envase => envase.nombreEnvase.toLowerCase().includes('barril')));
        const client = {
          tipoCerveza: tx.tipoCerveza, tipoEnvase: tx.tipoEnvase, bodega: tx.bodega,
          $transaction: async (callback: (inner: typeof tx) => Promise<unknown>) => callback(tx),
        } as unknown as PrismaClient;
        const result = await createPatioIngreso(actor.idUsuario, {
          codigoLote, idCerveza: cerveza.idCerveza, envase: 'Barril',
          cantidad: 12, numeroPallets: 5, fechaEnvasado: new Date().toISOString(),
          notaCalidad: 'Prueba reversible', fotos: ['data:image/png;base64,aGVsbG8='],
        }, client);
        const ids = result.rows.map(row => row.id);
        assert.equal(new Set(ids).size, 5);
        assert.equal(ids.length, 5);
        assert.ok(result.rows.every(row => row.lote === codigoLote && row.cantidad === 12 && row.estado === 'PATIO'));
        const lote = await tx.lote.findUnique({ where: { codigoLote } });
        assert.ok(lote);
        assert.deepEqual(JSON.parse(lote.fotos ?? '[]'), ['data:image/png;base64,aGVsbG8=']);
        assert.equal(await tx.palletPosicion.count({ where: { idPallet: { in: ids } } }), 5);
        assert.equal(await tx.notaCalidad.count({ where: { idPallet: { in: ids } } }), 5);
        throw rollback;
      }, { timeout: 20000 }), error => error === rollback);
      assert.equal(await prisma.lote.findUnique({ where: { codigoLote } }), null);
    } finally { await prisma.$disconnect(); }
  });
