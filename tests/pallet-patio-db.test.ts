import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prisma } from '../src/lib/prisma';
import { eliminarPalletPatio } from '../src/services/pallet-patio.service';

test('HU-12 MySQL: eliminación en Patio protegida por movimientos; rollback', { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
  const rollback = new Error('ROLLBACK_PATIO_HU12');
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const actor = await tx.usuario.findFirst({ where: { estado: true, tipoUsuario: { nombreTipo: 'Jefe de planta' } } });
      const cerveza = await tx.tipoCerveza.findFirst({ where: { activo: true } });
      const envase = await tx.tipoEnvase.findFirst({ where: { activo: true, nombreEnvase: { contains: 'Barril' } } });
      const patio = await tx.bodega.findFirst({ where: { tipo: 'PATIO' } });
      assert.ok(actor && cerveza && envase && patio);
      const lote = await tx.lote.create({ data: { codigoLote: `QA-PATIO-HU12-${Date.now()}`, idCerveza: cerveza.idCerveza, fechaProducida: new Date('2026-01-01') } });
      const base = { idLote: lote.idLote, idEnvase: envase.idEnvase, cantidadProductos: 10, fechaCreacion: new Date('2026-01-01'), fechaIngreso: new Date('2026-01-02'), fechaVencimiento: new Date('2027-01-01') };
      const enPatio = await tx.posicion.upsert({
        where: { idBodega_fila_columna_nivel: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 } },
        create: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1 }, update: {},
      });
      const client = { $transaction: (fn: any) => fn(tx) } as any;
      // Un pallet con movimientos registrados debe conservarse para no perder trazabilidad.
      const conMovimiento = await tx.pallet.create({ data: { ...base, estado: 'PATIO' } });
      await tx.palletPosicion.create({ data: { idPallet: conMovimiento.idPallet, idPosicion: enPatio.idPosicion, cantidad: 10, fechaIngreso: base.fechaIngreso } });
      await tx.movimiento.create({ data: { idUsuario: actor.idUsuario, idPallet: conMovimiento.idPallet, idPosicionDestino: enPatio.idPosicion, fechaMovimiento: new Date(), cantidad: 10 } });
      await assert.rejects(eliminarPalletPatio(actor.idUsuario, conMovimiento.idPallet, client), (e: any) => e.status === 409);
      assert.ok(await tx.pallet.findUnique({ where: { idPallet: conMovimiento.idPallet } }));
      const withNote = await tx.pallet.create({ data: { ...base, estado: 'PATIO' } });
      await tx.palletPosicion.create({ data: { idPallet: withNote.idPallet, idPosicion: enPatio.idPosicion, cantidad: 10, fechaIngreso: base.fechaIngreso } });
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
      await tx.palletPosicion.create({ data: { idPallet: clean.idPallet, idPosicion: enPatio.idPosicion, cantidad: 10, fechaIngreso: base.fechaIngreso } });
      await eliminarPalletPatio(actor.idUsuario, clean.idPallet, client);
      assert.equal(await tx.pallet.findUnique({ where: { idPallet: clean.idPallet } }), null);
      assert.ok(await tx.lote.findUnique({ where: { idLote: lote.idLote } }));
      assert.equal(await tx.auditoria.count({ where: { idEntidad: clean.idPallet, entidad: 'pallet', accion: 'ELIMINAR' } }), 1);
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
