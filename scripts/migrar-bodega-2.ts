import 'dotenv/config';
import { PrismaClient, TipoBodega } from '@prisma/client';
import type { ColumnaEstadoPallet } from './estado-pallet-sql';
import { SQL_CREAR_STOCK_BODEGA_2, sqlAgregarEstadoDesarmado } from './bodega-2-sql';

const prisma = new PrismaClient();

async function main() {
  const soloComprobar = process.argv.includes('--comprobar');
  try {
    // 1. Verificar/agregar DESARMADO en pallet.estado
    const columnas = await prisma.$queryRaw<ColumnaEstadoPallet[]>`
      SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT,
             CHARACTER_SET_NAME, COLLATION_NAME, EXTRA
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pallet' AND COLUMN_NAME = 'estado'
    `;
    if (columnas.length !== 1) throw new Error('No se encontró pallet.estado en la base configurada.');
    const sqlEnum = sqlAgregarEstadoDesarmado(columnas[0]);

    // 2. Verificar tabla stock_bodega_2
    const tablas = await prisma.$queryRaw<{ TABLE_NAME: string }[]>`
      SELECT TABLE_NAME
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_bodega_2'
    `;
    const faltaTabla = tablas.length === 0;

    // 3. Verificar bodega CAMARA_FRIO_2
    const bodega2 = await prisma.bodega.findFirst({ where: { tipo: TipoBodega.CAMARA_FRIO_2 } });

    if (soloComprobar) {
      console.log(`Estado DESARMADO: ${sqlEnum ? 'FALTA' : 'OK'}`);
      console.log(`Tabla stock_bodega_2: ${faltaTabla ? 'FALTA' : 'OK'}`);
      console.log(`Bodega 2 (CAMARA_FRIO_2): ${bodega2 ? 'OK' : 'FALTA'}`);
      return;
    }

    if (sqlEnum) {
      await prisma.$executeRawUnsafe(sqlEnum);
      console.log('✓ Estado DESARMADO agregado a pallet.estado.');
    } else {
      console.log('• Estado DESARMADO ya existe en pallet.estado.');
    }

    if (faltaTabla) {
      await prisma.$executeRawUnsafe(SQL_CREAR_STOCK_BODEGA_2);
      console.log('✓ Tabla stock_bodega_2 creada.');
    } else {
      console.log('• Tabla stock_bodega_2 ya existe.');
    }

    if (!bodega2) {
      await prisma.bodega.create({
        data: { nombre: 'Bodega 2', tipo: TipoBodega.CAMARA_FRIO_2, capacidad: 9999 },
      });
      console.log('✓ Bodega 2 (CAMARA_FRIO_2) creada.');
    } else {
      console.log(`• Bodega 2 ya existe (id=${bodega2.idBodega}).`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
