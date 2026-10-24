import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function hasPhotoColumn() {
  const columns = await prisma.$queryRaw<{ COLUMN_NAME: string }[]>`
    SELECT COLUMN_NAME FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lote' AND COLUMN_NAME = 'fotos'
  `;
  return columns.length > 0;
}

async function main() {
  try {
    if (!await hasPhotoColumn()) {
      console.log('La columna lote.fotos ya no existe. No se realizaron cambios.');
      return;
    }
    // Elimina únicamente las fotos; conserva las filas y demás campos del lote.
    await prisma.$executeRaw`ALTER TABLE lote DROP COLUMN fotos`;
    if (await hasPhotoColumn()) throw new Error('La columna lote.fotos todavía existe.');
    console.log('Columna lote.fotos eliminada. Los datos de lotes y pallets se conservan.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
