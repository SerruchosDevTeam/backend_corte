import type { ColumnaEstadoPallet } from './estado-pallet-sql';

const literal = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

// Amplía pallet.estado con DESARMADO conservando los valores y atributos actuales.
export function sqlAgregarEstadoDesarmado(columna: ColumnaEstadoPallet): string | null {
  const tipo = columna.COLUMN_TYPE;
  if (!/^enum\((?:'(?:[^'\\]|\\.|'')*')(?:,'(?:[^'\\]|\\.|'')*')*\)$/i.test(tipo)) {
    throw new Error('pallet.estado no es un enum reconocido. No se modificó la columna.');
  }
  if (tipo.includes("'DESARMADO'")) return null;
  if (columna.EXTRA || !['YES', 'NO'].includes(columna.IS_NULLABLE)) {
    throw new Error('pallet.estado tiene atributos no compatibles. No se modificó la columna.');
  }
  const atributos = [columna.CHARACTER_SET_NAME, columna.COLLATION_NAME];
  if (atributos.some(value => value && !/^[a-zA-Z0-9_]+$/.test(value))) {
    throw new Error('Codificación de columna no reconocida.');
  }
  const charset = columna.CHARACTER_SET_NAME ? ` CHARACTER SET ${columna.CHARACTER_SET_NAME}` : '';
  const collation = columna.COLLATION_NAME ? ` COLLATE ${columna.COLLATION_NAME}` : '';
  const nullable = columna.IS_NULLABLE === 'YES' ? ' NULL' : ' NOT NULL';
  const defecto = columna.COLUMN_DEFAULT === null
    ? (columna.IS_NULLABLE === 'YES' ? ' DEFAULT NULL' : '')
    : ` DEFAULT ${literal(columna.COLUMN_DEFAULT)}`;
  return `ALTER TABLE pallet MODIFY COLUMN estado ${tipo.slice(0, -1)},'DESARMADO')${charset}${collation}${nullable}${defecto} COMMENT ${literal(columna.COLUMN_COMMENT)}`;
}

export const SQL_CREAR_STOCK_BODEGA_2 = `
CREATE TABLE IF NOT EXISTS stock_bodega_2 (
  id_stock INT NOT NULL AUTO_INCREMENT,
  id_bodega INT NOT NULL,
  id_lote INT NOT NULL,
  cantidad_cajas INT NOT NULL,
  fecha_actualizacion DATETIME(0) NOT NULL,
  PRIMARY KEY (id_stock),
  UNIQUE KEY stock_bodega_2_id_bodega_id_lote_key (id_bodega, id_lote),
  CONSTRAINT stock_bodega_2_id_bodega_fkey FOREIGN KEY (id_bodega) REFERENCES bodega(id_bodega) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT stock_bodega_2_id_lote_fkey FOREIGN KEY (id_lote) REFERENCES lote(id_lote) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`.trim();
