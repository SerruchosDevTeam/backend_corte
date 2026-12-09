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
    const prefijo = `${new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'America/Santiago' }).formatToParts(new Date()).find(part => part.type === 'year')!.value.slice(-2)}-`;
    let codigoLote = '';
    try {
      await assert.rejects(prisma.$transaction(async tx => {
        const existentes = await tx.lote.findMany({ where: { codigoLote: { startsWith: prefijo } }, select: { codigoLote: true } });
        const ocupados = new Set(existentes.map(lote => lote.codigoLote));
        codigoLote = Array.from({ length: 999 }, (_, index) => `${prefijo}${String(index + 1).padStart(3, '0')}`)
          .find(codigo => !ocupados.has(codigo)) ?? '';
        assert.ok(codigoLote, 'No queda un ID de lote libre para la prueba.');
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
          codigoLote, idCerveza: cerveza.idCerveza, idEnvase: envases.find(envase => envase.nombreEnvase.toLowerCase().includes('barril'))!.idEnvase,
          cantidad: 12, numeroPallets: 5, fechaEnvasado: new Date().toISOString(),
          notaCalidad: 'Prueba reversible',
        }, client);
        const ids = result.rows.map(row => row.id);
        assert.equal(new Set(ids).size, 5);
        assert.equal(ids.length, 5);
        assert.ok(result.rows.every(row => row.lote === codigoLote && row.cantidad === 12 && row.estado === 'PATIO'));
        const lote = await tx.lote.findUnique({ where: { codigoLote } });
        assert.ok(lote);
        assert.equal('fotos' in lote, false);
        assert.equal(await tx.palletPosicion.count({ where: { idPallet: { in: ids } } }), 5);
        assert.equal(await tx.auditoria.count({ where: { entidad: 'pallet', accion: 'INGRESO_PATIO', idEntidad: { in: ids } } }), 5);
        assert.equal(await tx.notaCalidad.count({ where: { idPallet: { in: ids } } }), 5);
        const second = await createPatioIngreso(actor.idUsuario, {
          codigoLote, idCerveza: cerveza.idCerveza, idEnvase: envases.find(envase => envase.nombreEnvase.toLowerCase().includes('barril'))!.idEnvase,
          cantidad: 8, numeroPallets: 2, fechaEnvasado: new Date(Date.now() + 86400000).toISOString(),
          notaCalidad: 'Segundo ingreso del mismo lote',
        }, client);
        const secondIds = second.rows.map(row => row.id);
        assert.equal(secondIds.length, 2);
        assert.ok(secondIds.every(id => !ids.includes(id)));
        assert.equal(await tx.pallet.count({ where: { idLote: lote.idLote } }), 7);
        assert.ok(second.rows.every(row => row.fechaEnvasado.slice(0, 10) === lote.fechaProducida.toISOString().slice(0, 10)));
        assert.equal(await tx.palletPosicion.count({ where: { idPallet: { in: secondIds } } }), 2);
        assert.equal(await tx.auditoria.count({ where: { entidad: 'pallet', accion: 'INGRESO_PATIO', idEntidad: { in: secondIds } } }), 2);
        assert.equal(await tx.notaCalidad.count({ where: { idPallet: { in: secondIds } } }), 2);
        throw rollback;
      }, { timeout: 20000 }), error => error === rollback);
      assert.equal(await prisma.lote.findUnique({ where: { codigoLote } }), null);
    } finally { await prisma.$disconnect(); }
  });
