import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ColumnaEstadoPallet } from '../scripts/estado-pallet-sql';
import { SQL_CREAR_STOCK_BODEGA_2, sqlAgregarEstadoDesarmado } from '../scripts/bodega-2-sql';

const columna: ColumnaEstadoPallet = {
  COLUMN_TYPE: "enum('PATIO','EN_CAMARA','EN_CAMION','DESPACHADO','ENTREGADO','RESERVADO','ELIMINADO')",
  IS_NULLABLE: 'NO',
  COLUMN_DEFAULT: 'PATIO',
  COLUMN_COMMENT: '',
  EXTRA: '',
  CHARACTER_SET_NAME: 'utf8mb4',
  COLLATION_NAME: 'utf8mb4_unicode_ci',
};

test('HU-18: actualización de estado agrega DESARMADO sin quitar valores existentes', () => {
  const sql = sqlAgregarEstadoDesarmado(columna)!;
  assert.match(sql, /'ELIMINADO','DESARMADO'\)/);
  assert.match(sql, /NOT NULL DEFAULT 'PATIO'/);
  assert.match(sql, /CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci/);
  assert.equal(
    sqlAgregarEstadoDesarmado({ ...columna, COLUMN_TYPE: "enum('PATIO','ELIMINADO','DESARMADO')" }),
    null,
  );
});

test('HU-18: rechaza columnas no-enum o incompatibles y genera DDL válido para stock_bodega_2', () => {
  assert.throws(() => sqlAgregarEstadoDesarmado({ ...columna, COLUMN_TYPE: 'varchar(40)' }));
  assert.throws(() => sqlAgregarEstadoDesarmado({ ...columna, EXTRA: 'VIRTUAL GENERATED' }));
  assert.match(SQL_CREAR_STOCK_BODEGA_2, /CREATE TABLE IF NOT EXISTS stock_bodega_2/i);
  assert.match(SQL_CREAR_STOCK_BODEGA_2, /UNIQUE KEY .* \(id_bodega, id_lote\)/i);
});
