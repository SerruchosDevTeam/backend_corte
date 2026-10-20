import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const CAMERA_TYPE = 'CAMARA_FRIO_1' as const;
const POSITION_LEVELS: Record<string, number> = {
  'A-4': 4, 'B-4': 3, 'C-4': 2, 'D-4': 4,
  'D-2': 1, 'D-3': 2,
};

async function main() {
  try {
    const positionsAdded = await prisma.$transaction(async tx => {
      const warehouse = await tx.bodega.findFirst({ where: { tipo: CAMERA_TYPE } });
      if (!warehouse) throw new Error('No se encontró la cámara principal. No se modificó ninguna ubicación.');

      let added = 0;
      for (const [key, maxNivel] of Object.entries(POSITION_LEVELS)) {
        const [fila, columna] = key.split('-');
        for (let nivel = 1; nivel <= maxNivel; nivel++) {
          const existing = await tx.posicion.findFirst({
            where: { idBodega: warehouse.idBodega, fila, columna, nivel },
            select: { idPosicion: true },
          });
          if (!existing) {
            await tx.posicion.create({
              data: {
                idBodega: warehouse.idBodega,
                fila,
                columna,
                nivel,
                espacioFisico: `${fila}${columna}-N${nivel}`,
              },
            });
            added++;
          }
        }
      }

      await tx.bodega.update({ where: { idBodega: warehouse.idBodega }, data: { capacidad: 49 } });
      return added;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });

    console.log(`Zonas de cámara actualizadas: ${positionsAdded} posiciones añadidas; pallets conservan su ubicación actual.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error('No se pudo actualizar la distribución de cámara:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
