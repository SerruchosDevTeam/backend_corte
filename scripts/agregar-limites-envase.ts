import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Aditivo e idempotente: no borra ni recarga datos. Uso: pnpm db:limites-envase [--comprobar]
const prisma = new PrismaClient();
const iniciales: [string, number][] = [['Caja Latas', 72], ['Barril Slim', 14], ['Barril Euro', 16], ['Petainer', 72]];

async function existe(tabla: string, columna: string) {
  const filas = await prisma.$queryRaw<unknown[]>`
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${tabla} AND COLUMN_NAME = ${columna}`;
  return filas.length > 0;
}

async function main() {
  const faltan: [string, string, string][] = [
    ['tipo_envase', 'cantidad_maxima', 'ALTER TABLE tipo_envase ADD COLUMN cantidad_maxima INT NOT NULL DEFAULT 60'],
    ['pallet', 'version', 'ALTER TABLE pallet ADD COLUMN version INT NOT NULL DEFAULT 0'],
    ['nota_calidad', 'version', 'ALTER TABLE nota_calidad ADD COLUMN version INT NOT NULL DEFAULT 0'],
  ];
  try {
    const pendientes = [];
    for (const [tabla, columna, sql] of faltan) if (!(await existe(tabla, columna))) pendientes.push([tabla, columna, sql]);
    if (process.argv.includes('--comprobar')) {
      console.log(pendientes.length ? `Faltan: ${pendientes.map(p => `${p[0]}.${p[1]}`).join(', ')}` : 'Columnas al día.');
      return;
    }
    // SQL fijo, sin entradas del usuario.
    for (const [, , sql] of pendientes) await prisma.$executeRawUnsafe(sql);
    // Solo se fijan los valores iniciales de la columna recién creada; los ya editados por el Jefe de Planta se respetan.
    if (pendientes.some(p => p[1] === 'cantidad_maxima')) {
      for (const [nombre, max] of iniciales) {
        await prisma.tipoEnvase.updateMany({ where: { nombreEnvase: { startsWith: nombre } }, data: { cantidadMaxima: max } });
      }
    }
    console.log(pendientes.length ? 'Columnas agregadas.' : 'Nada que cambiar.');
  } finally { await prisma.$disconnect(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
