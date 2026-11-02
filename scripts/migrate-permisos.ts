import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { asegurarPermisos } from '../prisma/permisos';

const prisma = new PrismaClient();

async function main() {
  try {
    const creados = await asegurarPermisos(prisma);
    console.log(`Permisos actualizados: ${creados} permisos añadidos; los ya configurados no cambian.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
