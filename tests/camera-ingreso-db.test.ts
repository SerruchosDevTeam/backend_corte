import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { createPallet } from '../src/services/pallet.service';

test('Cámara: pallets de lata y barril comparten lote, cerveza y envasado',
  { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
    const rollback = new Error('ROLLBACK_CAMARA_LOTE');
    const codigoLoteNuevo = `QA-CAM-${Date.now()}`;
    try {
      await assert.rejects(prisma.$transaction(async tx => {
        const cervezas = await tx.tipoCerveza.findMany({ where: { activo: true }, take: 2 });
        const lata = await tx.tipoEnvase.findFirst({ where: { activo: true, nombreEnvase: { contains: 'Lata' } } });
        const barril = await tx.tipoEnvase.findFirst({ where: { activo: true, nombreEnvase: { contains: 'Barril' } } });
        // Cámara temporal aislada: la prueba no depende de celdas libres en el inventario real.
        const camara = await tx.bodega.create({ data: { nombre: `QA-CAMARA-${Date.now()}`, tipo: 'CAMARA_FRIO_1', capacidad: 3 } });
        await tx.posicion.createMany({ data: ['1', '2', '5'].map(columna => ({ idBodega: camara.idBodega, fila: 'A', columna, nivel: 1 })) });
        const posicion = camara && await tx.posicion.findFirst({ where: {
          idBodega: camara.idBodega, fila: 'A', columna: '1', nivel: 1,
        } });
        const posicionBarril = camara && await tx.posicion.findFirst({ where: {
          idBodega: camara.idBodega, fila: 'A', columna: '5', nivel: 1,
        } });
        const actor = await tx.usuario.findFirst({ where: { estado: true } });
        assert.ok(cervezas.length >= 2 && lata && barril && posicion && posicionBarril && actor);
        const client = {
          tipoCerveza: tx.tipoCerveza, tipoEnvase: tx.tipoEnvase,
          $transaction: (fn: (client: typeof tx) => Promise<unknown>) => fn(new Proxy(tx, {
            get(target, key) {
              if (key === 'bodega') return { ...target.bodega, findFirst: async () => ({ idBodega: camara.idBodega }) };
              return Reflect.get(target, key);
            },
          })),
        } as any;
        const input = { cantidadCajas: 12, codigoLoteNuevo,
          fechaProducida: '2026-01-01T00:00:00.000Z', estilo: cervezas[0].nombreCerveza,
          envase: 'Lata', posicion: { row: 0, col: 0, nivel: 1 } };
        const primero = await createPallet(input, actor.idUsuario, client);
        const segundo = await createPallet({ ...input, cantidadCajas: 20,
          envase: 'Barril', posicion: { row: 0, col: 4, nivel: 1 },
          fechaProducida: '2026-03-01T00:00:00.000Z' }, actor.idUsuario, client);
        assert.notEqual(primero.idPallet, segundo.idPallet);
        assert.equal(primero.idLote, segundo.idLote);
        assert.notEqual(primero.idEnvase, segundo.idEnvase);
        const lote = await tx.lote.findUnique({ where: { codigoLote: codigoLoteNuevo } });
        assert.equal(lote?.fechaProducida.toISOString().slice(0, 10), '2026-01-01');
        assert.equal(lote?.idCerveza, cervezas[0].idCerveza);
        assert.equal(await tx.lote.count({ where: { codigoLote: codigoLoteNuevo } }), 1);
        assert.equal(await tx.pallet.count({ where: { idLote: primero.idLote } }), 2);
        assert.equal(await tx.palletPosicion.count({ where: { pallet: { idLote: primero.idLote } } }), 2);
        assert.equal(primero.fechaVencimiento.toISOString(), segundo.fechaVencimiento.toISOString());
        // A1 ya está ocupada por el primer pallet: se usa una celda libre para llegar a la validación del lote.
        await assert.rejects(createPallet({ ...input, estilo: cervezas[1].nombreCerveza, posicion: { row: 0, col: 1, nivel: 1 } }, actor.idUsuario, client),
          (error: any) => error.status === 409 && /cerveza/.test(error.message));
        assert.equal(await tx.pallet.count({ where: { idLote: primero.idLote } }), 2);
        throw rollback;
      }, { timeout: 20000 }), error => error === rollback);
      assert.equal(await prisma.lote.findUnique({ where: { codigoLote: codigoLoteNuevo } }), null);
    } finally { await prisma.$disconnect(); }
  });
