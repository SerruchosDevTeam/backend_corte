import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { editPallet, getPalletEdit } from '../src/services/pallet-edit.service';
import { eliminarPalletPatio } from '../src/services/pallet-patio.service';

test('HU-09 MySQL: editar pallet y lote, conservar notas y anular sin borrar registros; rollback',
  { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
    const rollback = new Error('ROLLBACK_HU09');
    try {
      await assert.rejects(prisma.$transaction(async tx => {
        const actor = await tx.usuario.findFirst({ where: { estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } } });
        const cervezas = await tx.tipoCerveza.findMany({ where: { activo: true } });
        const envases = await tx.tipoEnvase.findMany({ where: { activo: true } });
        const patio = await tx.posicion.findFirst({ where: { bodega: { tipo: 'PATIO' } } });
        assert.ok(actor && cervezas.length >= 2 && envases.length >= 2 && patio);
        const lote = await tx.lote.create({ data: {
          codigoLote: `QA-HU09-${Date.now()}`, idCerveza: cervezas[0].idCerveza, fechaProducida: new Date('2026-01-01'),
        } });
        const data = { idLote: lote.idLote, idEnvase: envases[0].idEnvase, cantidadProductos: 20,
          estado: 'PATIO' as const, fechaCreacion: new Date('2026-01-02'), fechaIngreso: new Date('2026-01-02'),
          fechaVencimiento: new Date('2026-06-01') };
        const first = await tx.pallet.create({ data });
        const sibling = await tx.pallet.create({ data });
        await tx.palletPosicion.createMany({ data: [first, sibling].map(pallet => ({
          idPallet: pallet.idPallet, idPosicion: patio.idPosicion, cantidad: 20, fechaIngreso: data.fechaIngreso,
        })) });
        const note = await tx.notaCalidad.create({ data: {
          idPallet: first.idPallet, idUsuario: actor.idUsuario, fecha: new Date(), contenido: 'Nota original',
        } });
        const alert = await tx.alerta.create({ data: {
          idPallet: first.idPallet, tipoAlerta: 'QA', mensaje: 'Alerta conservada', fechaCreacion: new Date(),
        } });
        const client = { $transaction: (fn: any) => fn(tx) } as any;
        const original = await getPalletEdit(actor.idUsuario, first.idPallet, client);
        const individual = { revision: original.pallet.revision, revisionLote: original.lote.revision,
          alcance: 'pallet' as const, idCerveza: lote.idCerveza, idEnvase: envases[1].idEnvase,
          cantidad: 12, fechaEnvasado: '2025-12-26', notas: [{ idNota: note.idNota, idPallet: first.idPallet,
            contenidoOriginal: 'Nota original', contenido: 'Nota corregida' }] };
        await editPallet(actor.idUsuario, first.idPallet, individual, client);
        const saved = await getPalletEdit(actor.idUsuario, first.idPallet, client);
        assert.equal(saved.pallet.cantidad, 12);
        assert.equal(saved.pallet.fechaEnvasado, '2025-12-26');
        assert.equal((await tx.notaCalidad.findUniqueOrThrow({ where: { idNota: note.idNota } })).contenido, 'Nota corregida');
        assert.equal((await tx.pallet.findUniqueOrThrow({ where: { idPallet: sibling.idPallet } })).cantidadProductos, 20);
        await assert.rejects(editPallet(actor.idUsuario, first.idPallet, individual, client), (error: any) => error.status === 409);
        await assert.rejects(editPallet(actor.idUsuario, first.idPallet, { ...individual, revision: saved.pallet.revision,
          idCerveza: cervezas[1].idCerveza, notas: [] }, client), (error: any) => error.status === 400);
        await editPallet(actor.idUsuario, first.idPallet, { ...individual, alcance: 'lote',
          revision: saved.pallet.revision, revisionLote: saved.lote.revision,
          idCerveza: cervezas[1].idCerveza, notas: [] }, client);
        assert.equal((await tx.lote.findUniqueOrThrow({ where: { idLote: lote.idLote } })).idCerveza, cervezas[1].idCerveza);
        assert.equal((await tx.pallet.findUniqueOrThrow({ where: { idPallet: sibling.idPallet } })).cantidadProductos, 12);
        await eliminarPalletPatio(actor.idUsuario, first.idPallet, client);
        assert.equal((await tx.pallet.findUniqueOrThrow({ where: { idPallet: first.idPallet } })).estado, 'ELIMINADO');
        assert.ok(await tx.palletPosicion.findUnique({ where: { idPallet: first.idPallet } }));
        assert.equal(await tx.notaCalidad.count({ where: { idPallet: first.idPallet } }), 1);
        assert.equal((await tx.alerta.findUniqueOrThrow({ where: { idAlerta: alert.idAlerta } })).idPallet, first.idPallet);
        assert.equal(await tx.movimiento.count({ where: { idPallet: first.idPallet } }), 1);
        assert.equal((await tx.pallet.findUniqueOrThrow({ where: { idPallet: sibling.idPallet } })).estado, 'PATIO');
        assert.ok(await tx.lote.findUnique({ where: { idLote: lote.idLote } }));
        await assert.rejects(getPalletEdit(actor.idUsuario, first.idPallet, client), (error: any) => error.status === 409);
        throw rollback;
      }, { timeout: 30000 }), error => error === rollback);
    } finally { await prisma.$disconnect(); }
  });
