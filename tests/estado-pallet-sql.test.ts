import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sqlAgregarEstadoEliminado, type ColumnaEstadoPallet } from '../scripts/estado-pallet-sql';

const columna: ColumnaEstadoPallet = {
  COLUMN_TYPE: "enum('PATIO','EN_CAMARA','EN_CAMION','DESPACHADO','ENTREGADO','RESERVADO')",
  IS_NULLABLE: 'NO', COLUMN_DEFAULT: 'PATIO', COLUMN_COMMENT: '', EXTRA: '',
  CHARACTER_SET_NAME: 'utf8mb4', COLLATION_NAME: 'utf8mb4_unicode_ci',
};
test('actualización de estado agrega ELIMINADO sin retirar estados ni cambiar el valor inicial', () => {
  const sql = sqlAgregarEstadoEliminado(columna)!;
  assert.match(sql, /'ENTREGADO','RESERVADO','ELIMINADO'\)/);
  assert.match(sql, /NOT NULL DEFAULT 'PATIO'/);
  assert.match(sql, /CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci/);
  assert.equal(sqlAgregarEstadoEliminado({ ...columna, COLUMN_TYPE: "enum('PATIO','ELIMINADO')" }), null);
});
test('actualización conserva estados adicionales, comentario y nulabilidad; rechaza estructuras inesperadas', () => {
  const sql = sqlAgregarEstadoEliminado({ ...columna, COLUMN_TYPE: "enum('PATIO','OTRO')", IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, COLUMN_COMMENT: "Estado del 'pallet'" })!;
  assert.match(sql, /'OTRO','ELIMINADO'/);
  assert.match(sql, /NULL DEFAULT NULL COMMENT 'Estado del ''pallet'''/);
  assert.throws(() => sqlAgregarEstadoEliminado({ ...columna, COLUMN_TYPE: 'varchar(40)' }));
  assert.throws(() => sqlAgregarEstadoEliminado({ ...columna, EXTRA: 'VIRTUAL GENERATED' }));
});
