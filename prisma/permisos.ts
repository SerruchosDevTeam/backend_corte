import type { PrismaClient } from '@prisma/client';

const PERMISOS = [
  { nombrePermiso: 'pallets.reorganizar', descripcion: 'Reorganizar cámara' },
  { nombrePermiso: 'pallets.editar', descripcion: 'Editar pallets' },
];

// Corre en cada arranque: solo un permiso nuevo se concede a todos los cargos,
// para no reactivar lo que el jefe de planta haya desactivado en Configuración.
export async function asegurarPermisos(db: PrismaClient) {
  const cargos = await db.tipoUsuario.findMany({ select: { idTipoUsuario: true } });
  let creados = 0;
  for (const permiso of PERMISOS) {
    if (await db.permiso.findUnique({ where: { nombrePermiso: permiso.nombrePermiso } })) continue;
    await db.permiso.create({ data: { ...permiso, tiposUsuarios: { create: cargos } } });
    creados++;
  }
  return creados;
}
