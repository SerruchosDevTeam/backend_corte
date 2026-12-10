import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Idempotente, sin reset ni seed. Deja los cargos así:
//   "Calidad"    -> "Encargado de calidad" (rol ENCARGADO_CALIDAD, edita pallets)
//   "Encargado"  -> usuarios pasan a "Ayudante" (rol OPERARIO, trabajador común)
const prisma = new PrismaClient();

async function fusionar(origen: string, destino: string) {
  const a = await prisma.tipoUsuario.findFirst({ where: { nombreTipo: origen } });
  if (!a) return console.log(`No hay cargo "${origen}": nada que hacer.`);
  const b = await prisma.tipoUsuario.findFirst({ where: { nombreTipo: destino } });
  if (!b) {
    await prisma.tipoUsuario.update({ where: { idTipoUsuario: a.idTipoUsuario }, data: { nombreTipo: destino } });
    return console.log(`Cargo "${origen}" renombrado a "${destino}".`);
  }
  const movidos = await prisma.usuario.updateMany({ where: { idTipoUsuario: a.idTipoUsuario }, data: { idTipoUsuario: b.idTipoUsuario } });
  await prisma.tipoUsuario.delete({ where: { idTipoUsuario: a.idTipoUsuario } });
  console.log(`Usuarios movidos de "${origen}" a "${destino}": ${movidos.count}. Cargo "${origen}" eliminado.`);
}

async function main() {
  await fusionar('Calidad', 'Encargado de calidad');
  await fusionar('Encargado', 'Ayudante');
}

main().finally(() => prisma.$disconnect());
