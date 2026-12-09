import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { getPalletEdit, editPallet } from '../src/services/pallet-edit.service';
import { getWarehousePalletDetail } from '../src/services/warehouse-inventory.service';
import { agregarNotaCalidad } from '../src/services/pallet-operations.service';

test('HU-12 MySQL: edición individual y masiva, concurrencia y reglas de cámara; rollback total',
  { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
    const rollback = new Error('ROLLBACK_HU12');
    let id: number | undefined;
    try {
      await assert.rejects(prisma.$transaction(async tx => {
        const actor = await tx.usuario.findFirst({ where: { estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } } });
        const cervezas = await tx.tipoCerveza.findMany({ where: { activo: true } });
        const envases = await tx.tipoEnvase.findMany({ where: { activo: true } });
        const barril = envases.find(e => e.nombreEnvase.toLowerCase().includes('barril'))!;
        const lata = envases.find(e => e.nombreEnvase.toLowerCase().includes('lata'))!;
        const patio = await tx.posicion.findFirst({ where: { bodega: { tipo: 'PATIO' } } });
        assert.ok(actor && cervezas.length >= 2 && barril && lata && patio);
        const lote = await tx.lote.create({ data: { codigoLote: `QA-HU12-${Date.now()}`, idCerveza: cervezas[0].idCerveza, fechaProducida: new Date('2026-01-01') } });
        const data = { idLote: lote.idLote, idEnvase: barril.idEnvase, cantidadProductos: 20, estado: 'PATIO' as const,
          fechaCreacion: new Date('2026-01-02'), fechaIngreso: new Date('2026-01-02'), fechaVencimiento: new Date('2026-06-01') };
        const first = await tx.pallet.create({ data });
        const sibling = await tx.pallet.create({ data });
        id = first.idPallet;
        await tx.palletPosicion.createMany({ data: [first, sibling].map(p => ({ idPallet: p.idPallet, idPosicion: patio.idPosicion, cantidad: 20, fechaIngreso: data.fechaIngreso })) });
        const client = { $transaction: (fn: any) => fn(tx) } as any;
        const original = await getPalletEdit(actor.idUsuario, id, client);
        const changes = { revision: original.pallet.revision, revisionLote: original.lote.revision, alcance: 'pallet' as const,
          idCerveza: lote.idCerveza, idEnvase: lata.idEnvase,
          cantidad: 12, fechaEnvasado: '2025-12-26', nota: 'Control HU12' };
        await editPallet(actor.idUsuario, id, changes, client);
        const saved = await getPalletEdit(actor.idUsuario, id, client);
        assert.equal(saved.pallet.cantidad, 12);
        assert.equal(saved.pallet.idCerveza, lote.idCerveza);
        assert.equal(saved.pallet.fechaEnvasado, '2025-12-26');
        assert.equal(saved.pallet.fechaIngreso, '2026-01-02');
        assert.equal(saved.pallet.fechaVencimiento, '2026-05-26');
        const individualDetail = await getWarehousePalletDetail(actor.idUsuario, id, 'PATIO', tx as any);
        assert.equal(individualDetail.fechaEnvasado.slice(0, 10), '2025-12-26');
        assert.equal(individualDetail.vencimiento.slice(0, 10), '2026-05-26');
        assert.equal(saved.pallet.idEnvase, lata.idEnvase);
        assert.equal(saved.pallet.lote, lote.codigoLote);
        assert.equal(saved.pallet.estado, 'PATIO');
        assert.equal((await tx.palletPosicion.findUnique({ where: { idPallet: id } }))!.cantidad, 12);
        const registro = await tx.auditoria.findFirstOrThrow({ where: { idEntidad: id, entidad: 'pallet', accion: 'EDITAR' } });
        const edicion = JSON.parse(registro.detalle!);
        assert.equal(registro.idUsuario, actor.idUsuario);
        assert.deepEqual(edicion.cambios.map((c: any) => c.campo), ['Envase', 'Cantidad', 'Fecha de envase']);
        assert.deepEqual(edicion.cambios.find((c: any) => c.campo === 'Cantidad'), { campo: 'Cantidad', antes: '20', despues: '12' });
        assert.equal(edicion.nota, true);
        assert.deepEqual(await tx.pallet.findUnique({ where: { idPallet: sibling.idPallet } }), sibling);
        assert.equal((await getPalletEdit(actor.idUsuario, sibling.idPallet, client)).pallet.fechaEnvasado, '2026-01-01');
        assert.deepEqual(await tx.lote.findUnique({ where: { idLote: lote.idLote } }), lote);
        assert.equal(await tx.notaCalidad.count({ where: { idPallet: id } }), 1);
        await assert.rejects(editPallet(actor.idUsuario, id, changes, client), (e: any) => e.status === 409);
        assert.equal(await tx.notaCalidad.count({ where: { idPallet: id } }), 1);
        await assert.rejects(editPallet(actor.idUsuario, id, { ...changes, revision: saved.pallet.revision, idCerveza: cervezas[1].idCerveza }, client),
          (e: any) => e.status === 400 && /lote/.test(e.message));
        const beerEdit = { ...changes, alcance: 'lote' as const, revision: saved.pallet.revision,
          revisionLote: saved.lote.revision, idCerveza: cervezas[1].idCerveza, nota: '' };
        await editPallet(actor.idUsuario, id, beerEdit, client);
        const expiracionNueva = new Date('2025-12-26T00:00:00Z');
        expiracionNueva.setUTCDate(expiracionNueva.getUTCDate() + cervezas[1].vidaUtil);
        assert.equal((await getPalletEdit(actor.idUsuario, id, client)).pallet.fechaVencimiento, expiracionNueva.toISOString().slice(0, 10));
        assert.equal((await tx.lote.findUnique({ where: { idLote: lote.idLote } }))!.idCerveza, cervezas[1].idCerveza);
        assert.equal((await getPalletEdit(actor.idUsuario, id, client)).pallet.idCerveza, cervezas[1].idCerveza);
        assert.equal((await getPalletEdit(actor.idUsuario, sibling.idPallet, client)).pallet.idCerveza, cervezas[1].idCerveza);
        assert.equal((await tx.pallet.findUnique({ where: { idPallet: sibling.idPallet } }))!.cantidadProductos, 12);
        assert.equal((await tx.palletPosicion.findUnique({ where: { idPallet: sibling.idPallet } }))!.cantidad, 12);
        await assert.rejects(editPallet(actor.idUsuario, id, beerEdit, client), (e: any) => e.status === 409);
        const snapshot = await getPalletEdit(actor.idUsuario, id, client);
        await tx.pallet.update({ where: { idPallet: sibling.idPallet }, data: { cantidadProductos: 13 } });
        await assert.rejects(editPallet(actor.idUsuario, id, { ...beerEdit, revision: snapshot.pallet.revision,
          revisionLote: snapshot.lote.revision }, client), (e: any) => e.status === 409);
        await tx.pallet.update({ where: { idPallet: sibling.idPallet }, data: { cantidadProductos: 12 } });
        // Una lata en zona exclusiva de barriles debe rechazarse sin escrituras.
        const barrelPosition = await tx.posicion.findFirst({ where: { bodega: { tipo: 'CAMARA_FRIO_1' }, fila: 'A', columna: '5', nivel: 1 } });
        assert.ok(barrelPosition);
        await tx.pallet.update({ where: { idPallet: id }, data: { estado: 'EN_CAMARA', idEnvase: barril.idEnvase } });
        await tx.palletPosicion.update({ where: { idPallet: id }, data: { idPosicion: barrelPosition.idPosicion } });
        const inCamera = await getPalletEdit(actor.idUsuario, id, client);
        await assert.rejects(editPallet(actor.idUsuario, id, { ...beerEdit, alcance: 'pallet', revision: inCamera.pallet.revision }, client), (e: any) => e.status === 400 && /posición/.test(e.message));
        assert.equal((await tx.pallet.findUnique({ where: { idPallet: id } }))!.idEnvase, barril.idEnvase);
        await editPallet(actor.idUsuario, id, { ...beerEdit, alcance: 'pallet', revision: inCamera.pallet.revision, idEnvase: barril.idEnvase, cantidad: 11, fechaEnvasado: '2025-12-20' }, client);
        assert.equal((await getPalletEdit(actor.idUsuario, id, client)).pallet.fechaEnvasado, '2025-12-20');
        assert.equal((await getPalletEdit(actor.idUsuario, id, client)).pallet.cantidad, 11);
        // Bodega 2 utiliza la misma edición sin alterar el estado ni la ubicación.
        const bodega2 = await tx.bodega.create({ data: { nombre: 'QA HU12', tipo: 'CAMARA_FRIO_2', capacidad: 1 } });
        const pos2 = await tx.posicion.create({ data: { idBodega: bodega2.idBodega, fila: 'A', columna: '1', nivel: 1 } });
        await tx.palletPosicion.update({ where: { idPallet: id }, data: { idPosicion: pos2.idPosicion } });
        const inBodega = await getPalletEdit(actor.idUsuario, id, client);
        await editPallet(actor.idUsuario, id, { ...beerEdit, alcance: 'pallet', revision: inBodega.pallet.revision, cantidad: 8, fechaEnvasado: '2025-12-19' }, client);
        assert.equal((await getPalletEdit(actor.idUsuario, id, client)).pallet.fechaEnvasado, '2025-12-19');
        assert.equal((await getPalletEdit(actor.idUsuario, id, client)).pallet.cantidad, 8);
        assert.equal((await tx.palletPosicion.findUnique({ where: { idPallet: id } }))!.idPosicion, pos2.idPosicion);
        await agregarNotaCalidad(actor.idUsuario, id, 'Nota Bodega 2', client);
        const detalleBodega = await getWarehousePalletDetail(actor.idUsuario, id, 'CAMARA_FRIO_2', tx as any);
        assert.ok(detalleBodega.notas.some(nota => nota.contenido === 'Nota Bodega 2'));
        await assert.rejects(getWarehousePalletDetail(actor.idUsuario, id, 'PATIO', tx as any), (e: any) => e.status === 404);
        // Corregir una nota conserva su ID, autor y fecha; otra nota no cambia.
        const notaOriginal = await tx.notaCalidad.findFirstOrThrow({ where: { idPallet: id } });
        const otrasNotas = await tx.notaCalidad.findMany({ where: { idPallet: id, idNota: { not: notaOriginal.idNota } } });
        const paraNotas = await getPalletEdit(actor.idUsuario, id, client);
        const editarNota = { ...beerEdit, alcance: 'pallet' as const, revision: paraNotas.pallet.revision,
          idEnvase: paraNotas.pallet.idEnvase, cantidad: 8, fechaEnvasado: '2025-12-19',
          notas: [{ idNota: notaOriginal.idNota, idPallet: id, contenidoOriginal: notaOriginal.contenido, contenido: 'Nota corregida' }],
        };
        await editPallet(actor.idUsuario, id, editarNota, client);
        assert.deepEqual(await tx.notaCalidad.findUnique({ where: { idNota: notaOriginal.idNota } }), { ...notaOriginal, contenido: 'Nota corregida', version: notaOriginal.version + 1 });
        // CA-09: la edición sube la versión del pallet en la BD.
        assert.equal((await tx.pallet.findUniqueOrThrow({ where: { idPallet: id } })).version > 0, true);
        assert.deepEqual(await tx.notaCalidad.findMany({ where: { idPallet: id, idNota: { not: notaOriginal.idNota } } }), otrasNotas);
        await assert.rejects(editPallet(actor.idUsuario, id, editarNota, client), (e: any) => e.status === 409 && /cambió/.test(e.message));
        // Una edición de lote puede corregir notas de varios pallets sin mezclarlas.
        await agregarNotaCalidad(actor.idUsuario, sibling.idPallet, 'Nota del segundo pallet', client);
        const loteNotas = await getPalletEdit(actor.idUsuario, id, client);
        const notasLote = loteNotas.notas.filter(n => n.idNota === notaOriginal.idNota || n.idPallet === sibling.idPallet)
          .map(n => ({ idNota: n.idNota, idPallet: n.idPallet, contenidoOriginal: n.contenido, contenido: `Corregida #${n.idPallet}` }));
        await editPallet(actor.idUsuario, id, { ...editarNota, alcance: 'lote', revisionLote: loteNotas.lote.revision,
          revision: loteNotas.pallet.revision, notas: notasLote,
        }, client);
        for (const nota of notasLote) assert.equal((await tx.notaCalidad.findUniqueOrThrow({ where: { idNota: nota.idNota } })).contenido, nota.contenido);
        throw rollback;
      }, { timeout: 20000 }), e => e === rollback);
      assert.ok(id);
      assert.equal(await prisma.pallet.findUnique({ where: { idPallet: id } }), null);
    } finally { await prisma.$disconnect(); }
  });
