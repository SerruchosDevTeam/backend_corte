import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { devolverAPatio, eliminarPalletPatio } from '../src/services/pallet-patio.service';

test('HU-12 MySQL: devolución, compactación y eliminación protegida; rollback', { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
  const rollback = new Error('ROLLBACK_PATIO_HU12');
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const actor = await tx.usuario.findFirst({ where: { estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } } });
      const cerveza = await tx.tipoCerveza.findFirst({ where: { activo: true } });
      const envase = await tx.tipoEnvase.findFirst({ where: { activo: true, nombreEnvase: { contains: 'Barril' } } });
      const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
      assert.ok(actor && cerveza && envase && patio);
      const camera = await tx.bodega.create({ data: { nombre: `QA-CAM-HU12-${Date.now()}`, tipo: 'CAMARA_FRIO_1', capacidad: 4 } });
      const levels = await Promise.all([1, 2, 3].map(nivel => tx.posicion.create({ data: { idBodega: camera.idBodega, fila: 'A', columna: '5', nivel } })));
      const lote = await tx.lote.create({ data: { codigoLote: `QA-PATIO-HU12-${Date.now()}`, idCerveza: cerveza.idCerveza, fechaProducida: new Date('2026-01-01') } });
      const base = { idLote: lote.idLote, idEnvase: envase.idEnvase, cantidadProductos: 10, fechaCreacion: new Date('2026-01-01'), fechaIngreso: new Date('2026-01-02'), fechaVencimiento: new Date('2027-01-01') };
      const first = await tx.pallet.create({ data: { ...base, estado: 'EN_CAMARA' } });
      const second = await tx.pallet.create({ data: { ...base, estado: 'EN_CAMARA' } });
      await tx.palletPosicion.createMany({ data: [first, second].map((p, index) => ({ idPallet: p.idPallet, idPosicion: levels[index].idPosicion, cantidad: 10, fechaIngreso: base.fechaIngreso })) });
      await tx.notaCalidad.create({ data: { idPallet: first.idPallet, idUsuario: actor.idUsuario, fecha: new Date(), contenido: 'Nota conservada' } });
      const client = { $transaction: (fn: any) => fn(tx) } as any;
      await devolverAPatio(actor.idUsuario, first.idPallet, client);
      const moved = await tx.pallet.findUniqueOrThrow({ where: { idPallet: first.idPallet }, include: { posicionActual: { include: { posicion: { include: { bodega: true } } } } } });
      assert.equal(moved.estado, 'PATIO');
      assert.equal(moved.posicionActual?.posicion.bodega.tipo, 'PATIO');
      assert.equal((await tx.palletPosicion.findUniqueOrThrow({ where: { idPallet: second.idPallet } })).idPosicion, levels[0].idPosicion);
      assert.equal(await tx.notaCalidad.count({ where: { idPallet: first.idPallet } }), 1);
      assert.equal(await tx.movimiento.count({ where: { idPallet: first.idPallet } }), 1);
      assert.equal(await tx.movimiento.count({ where: { idPallet: second.idPallet } }), 1);
      await assert.rejects(eliminarPalletPatio(actor.idUsuario, first.idPallet, client), (e: any) => e.status === 409);
      assert.ok(await tx.pallet.findUnique({ where: { idPallet: first.idPallet } }));
      const withNote = await tx.pallet.create({ data: { ...base, estado: 'PATIO' } });
      await tx.palletPosicion.create({ data: { idPallet: withNote.idPallet, idPosicion: moved.posicionActual!.idPosicion, cantidad: 10, fechaIngreso: base.fechaIngreso } });
      await tx.notaCalidad.create({ data: { idPallet: withNote.idPallet, idUsuario: actor.idUsuario, fecha: new Date(), contenido: 'Nota sin movimientos' } });
      const alert = await tx.alerta.create({ data: { idPallet: withNote.idPallet, tipoAlerta: 'QA', mensaje: 'Alerta conservada', fechaCreacion: new Date() } });
      await eliminarPalletPatio(actor.idUsuario, withNote.idPallet, client);
      assert.equal(await tx.pallet.findUnique({ where: { idPallet: withNote.idPallet } }), null);
      const archived = await tx.auditoria.findFirstOrThrow({ where: { idEntidad: withNote.idPallet, entidad: 'pallet', accion: 'PRESERVAR_NOTA' } });
      const savedNote = JSON.parse(archived.detalle!);
      assert.equal(savedNote.contenido, 'Nota sin movimientos');
      assert.equal(savedNote.idUsuarioOriginal, actor.idUsuario);
      assert.equal((await tx.alerta.findUniqueOrThrow({ where: { idAlerta: alert.idAlerta } })).idPallet, null);
      const savedAlert = await tx.auditoria.findFirstOrThrow({ where: { idEntidad: withNote.idPallet, entidad: 'pallet', accion: 'PRESERVAR_ALERTA' } });
      assert.equal(JSON.parse(savedAlert.detalle!).idAlerta, alert.idAlerta);
      const clean = await tx.pallet.create({ data: { ...base, estado: 'PATIO' } });
      await tx.palletPosicion.create({ data: { idPallet: clean.idPallet, idPosicion: moved.posicionActual!.idPosicion, cantidad: 10, fechaIngreso: base.fechaIngreso } });
      await eliminarPalletPatio(actor.idUsuario, clean.idPallet, client);
      assert.equal(await tx.pallet.findUnique({ where: { idPallet: clean.idPallet } }), null);
      assert.ok(await tx.lote.findUnique({ where: { idLote: lote.idLote } }));
      assert.equal(await tx.auditoria.count({ where: { idEntidad: clean.idPallet, entidad: 'pallet', accion: 'ELIMINAR' } }), 1);
      await assert.rejects(devolverAPatio(actor.idUsuario, first.idPallet, client), (e: any) => e.status === 409);
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
