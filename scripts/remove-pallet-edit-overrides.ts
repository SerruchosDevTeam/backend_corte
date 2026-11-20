import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
async function main() {
  const columns = await prisma.$queryRaw<{ COLUMN_NAME: string }[]>`
    SELECT COLUMN_NAME FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pallet'
      AND COLUMN_NAME IN ('id_cerveza_individual', 'fecha_envasado_individual')`;
  const names = new Set(columns.map(column => column.COLUMN_NAME));
  if (names.size === 0) { console.log('Las columnas individuales ya no existen.'); return; }
  if (names.size !== 2) throw new Error('El esquema tiene solo una de las dos columnas; revisar manualmente.');

  const differences = await prisma.$queryRaw<{ total: bigint }[]>`
    SELECT COUNT(*) AS total FROM pallet p JOIN lote l ON l.id_lote = p.id_lote
    WHERE (p.id_cerveza_individual IS NOT NULL AND p.id_cerveza_individual <> l.id_cerveza)
       OR (p.fecha_envasado_individual IS NOT NULL AND p.fecha_envasado_individual <> l.fecha_producida)`;
  if (Number(differences[0].total) > 0) {
    throw new Error('Hay valores individuales distintos de los del lote. No se borraron columnas para evitar pérdida de datos.');
  }
  const keys = await prisma.$queryRaw<{ CONSTRAINT_NAME: string }[]>`
    SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pallet'
      AND COLUMN_NAME = 'id_cerveza_individual' AND REFERENCED_TABLE_NAME IS NOT NULL`;
  for (const key of keys) {
    if (!/^[a-zA-Z0-9_]+$/.test(key.CONSTRAINT_NAME)) throw new Error('Nombre de restricción inesperado.');
    await prisma.$executeRawUnsafe(`ALTER TABLE pallet DROP FOREIGN KEY \`${key.CONSTRAINT_NAME}\``);
  }
  await prisma.$executeRaw`ALTER TABLE pallet DROP COLUMN id_cerveza_individual, DROP COLUMN fecha_envasado_individual`;
  console.log('Columnas individuales eliminadas; pallets y lotes conservados.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
