import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { leerPermisosCargoSiExisten } from './config-permisos.service';

// HU-09 CA-14: editar y eliminar pallets solo lo hacen Encargado de calidad y Jefe de Planta.
export const canEditPallets = (name: string) => ['jefe de planta', 'encargado de calidad', 'calidad'].includes(name.trim().toLowerCase());

// HU-12 CA-04: todos los cargos con cuenta activa pueden reorganizar la cámara.
export const canManagePallets = (_name?: string) => true;

// HU-08: el historial de movimientos y los pallets del lote son visibles para todos los cargos.
export const canViewHistory = (_name?: string) => true;

export async function palletPermissions(actorId: number, db: Pick<Prisma.TransactionClient, 'usuario'> = prisma) {
  const actor = await db.usuario.findUnique({ where: { idUsuario: actorId }, include: { tipoUsuario: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
  const permisosDb = db === prisma && actor.idTipoUsuario
    ? await leerPermisosCargoSiExisten(actor.idTipoUsuario)
    : null;
  if (permisosDb) {
    return {
      editar: permisosDb.has('Editar y eliminar pallets') || permisosDb.has('Editar y traspasar pallets'),
      traspasar: permisosDb.has('Traspasar entre bodegas') || permisosDb.has('Editar y traspasar pallets'),
      ingresar: permisosDb.has('Registrar ingresos') || permisosDb.has('Ingresos y despachos'),
      despachar: permisosDb.has('Registrar despachos') || permisosDb.has('Ingresos y despachos'),
      reorganizar: permisosDb.has('Registrar ingresos') || permisosDb.has('Ingresos y despachos') || permisosDb.has('Ver cámara y alertas'),
      historial: permisosDb.has('Consultar inventario') || permisosDb.has('Ver cámara y alertas'),
    };
  }
  const permitido = canManagePallets(actor.tipoUsuario.nombreTipo);
  const puedeEditar = canEditPallets(actor.tipoUsuario.nombreTipo);
  return {
    editar: puedeEditar,
    traspasar: puedeEditar,
    ingresar: true,
    despachar: true,
    reorganizar: permitido,
    historial: canViewHistory(actor.tipoUsuario.nombreTipo),
  };
}
