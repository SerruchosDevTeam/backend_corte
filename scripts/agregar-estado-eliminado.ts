import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { sqlAgregarEstadoEliminado, type ColumnaEstadoPallet } from './estado-pallet-sql';

const prisma = new PrismaClient();
async function main() {
  try {
    const columnas = await prisma.$queryRaw<ColumnaEstadoPallet[]>`
      SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT,
             CHARACTER_SET_NAME, COLLATION_NAME, EXTRA
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pallet' AND COLUMN_NAME = 'estado'
    `;
    if (columnas.length !== 1) throw new Error('No se encontró pallet.estado en la base configurada.');
    const sql = sqlAgregarEstadoEliminado(columnas[0]);
    if (!sql) { console.log('ELIMINADO ya existe. No se realizaron cambios.'); return; }
    if (process.argv.includes('--comprobar')) { console.log('Falta agregar ELIMINADO. Comprobación sin cambios.'); return; }
    // SQL construido exclusivamente con metadatos validados, sin entradas del usuario.
    await prisma.$executeRawUnsafe(sql);
    console.log('Estado ELIMINADO agregado. Se conservaron los registros y estados existentes.');
  } finally { await prisma.$disconnect(); }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
