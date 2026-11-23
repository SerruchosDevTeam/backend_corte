export interface ColumnaEstadoPallet {
  COLUMN_TYPE: string;
  IS_NULLABLE: string;
  COLUMN_DEFAULT: string | null;
  COLUMN_COMMENT: string;
  CHARACTER_SET_NAME: string | null;
  COLLATION_NAME: string | null;
  EXTRA: string;
}

const literal = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

// Solo amplía este enum. Conserva sus valores actuales y atributos de columna.
export function sqlAgregarEstadoEliminado(columna: ColumnaEstadoPallet): string | null {
  const tipo = columna.COLUMN_TYPE;
  if (!/^enum\((?:'(?:[^'\\]|\\.|'')*')(?:,'(?:[^'\\]|\\.|'')*')*\)$/i.test(tipo)) {
    throw new Error('pallet.estado no es un enum reconocido. No se modificó la columna.');
  }
  if (tipo.includes("'ELIMINADO'")) return null;
  if (columna.EXTRA || !['YES', 'NO'].includes(columna.IS_NULLABLE)) {
    throw new Error('pallet.estado tiene atributos no compatibles. No se modificó la columna.');
  }
  const atributos = [columna.CHARACTER_SET_NAME, columna.COLLATION_NAME];
  if (atributos.some(value => value && !/^[a-zA-Z0-9_]+$/.test(value))) throw new Error('Codificación de columna no reconocida.');
  const charset = columna.CHARACTER_SET_NAME ? ` CHARACTER SET ${columna.CHARACTER_SET_NAME}` : '';
  const collation = columna.COLLATION_NAME ? ` COLLATE ${columna.COLLATION_NAME}` : '';
  const nullable = columna.IS_NULLABLE === 'YES' ? ' NULL' : ' NOT NULL';
  const defecto = columna.COLUMN_DEFAULT === null
    ? (columna.IS_NULLABLE === 'YES' ? ' DEFAULT NULL' : '') : ` DEFAULT ${literal(columna.COLUMN_DEFAULT)}`;
  return `ALTER TABLE pallet MODIFY COLUMN estado ${tipo.slice(0, -1)},'ELIMINADO')${charset}${collation}${nullable}${defecto} COMMENT ${literal(columna.COLUMN_COMMENT)}`;
}
