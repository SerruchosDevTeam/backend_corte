import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

// Idempotente: renombra el cargo "Calidad" a "Encargado de calidad". Sin reset ni seed.
const prisma = new PrismaClient();

async function main() {
  const antiguo = await prisma.tipoUsuario.findFirst({ where: { nombreTipo: 'Calidad' } });
  const nuevo = await prisma.tipoUsuario.findFirst({ where: { nombreTipo: 'Encargado de calidad' } });
  if (!antiguo) return console.log('No hay cargo "Calidad": nada que renombrar.');
  if (!nuevo) {
    await prisma.tipoUsuario.update({ where: { idTipoUsuario: antiguo.idTipoUsuario }, data: { nombreTipo: 'Encargado de calidad' } });
    return console.log('Cargo "Calidad" renombrado a "Encargado de calidad".');
  }
  const movidos = await prisma.usuario.updateMany({ where: { idTipoUsuario: antiguo.idTipoUsuario }, data: { idTipoUsuario: nuevo.idTipoUsuario } });
  await prisma.tipoUsuario.delete({ where: { idTipoUsuario: antiguo.idTipoUsuario } });
  console.log(`Usuarios movidos a "Encargado de calidad": ${movidos.count}. Cargo "Calidad" eliminado.`);
}

main().finally(() => prisma.$disconnect());
