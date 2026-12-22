import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma';

const INCLUDE_USUARIO = { usuario: { select: { nombre: true, apellidoPaterno: true } } } as const;

export interface FiltrosBitacora {
  idUsuario?: number;
  accion?: string;
  entidad?: string;
  desde?: Date;
  hasta?: Date;
  page?: number;
  pageSize?: number;
}

// HU-19 (CA-04): lista la bitácora de auditoría con filtros y paginación (sin el tope de 100).
export async function listBitacora(filtros: FiltrosBitacora, db: PrismaClient = prisma) {
  const page = Math.max(1, filtros.page ?? 1);
  const pageSize = Math.min(Math.max(1, filtros.pageSize ?? 50), 200);

  const where: Prisma.AuditoriaWhereInput = {};
  if (filtros.idUsuario) where.idUsuario = filtros.idUsuario;
  if (filtros.accion) where.accion = filtros.accion;
  if (filtros.entidad) where.entidad = filtros.entidad;
  if (filtros.desde || filtros.hasta) {
    where.fechaHora = {
      ...(filtros.desde ? { gte: filtros.desde } : {}),
      ...(filtros.hasta ? { lte: filtros.hasta } : {}),
    };
  }

  const [total, registros] = await Promise.all([
    db.auditoria.count({ where }),
    db.auditoria.findMany({
      where,
      include: INCLUDE_USUARIO,
      orderBy: [{ fechaHora: 'desc' }, { idLog: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    registros: registros.map(r => ({
      id: r.idLog,
      usuario: `${r.usuario.nombre} ${r.usuario.apellidoPaterno}`,
      accion: r.accion,
      entidad: r.entidad,
      idEntidad: r.idEntidad,
      detalle: r.detalle,
      motivo: r.motivo,
      fechaHora: r.fechaHora.toISOString(),
    })),
  };
}

// HU-19 (CA-04): usuarios que aparecen en la bitácora, para poblar el filtro de la vista.
export async function listBitacoraUsuarios(db: PrismaClient = prisma) {
  const ids = await db.auditoria.findMany({
    distinct: ['idUsuario'],
    select: { idUsuario: true },
  });
  const usuarios = await db.usuario.findMany({
    where: { idUsuario: { in: ids.map(i => i.idUsuario) } },
    select: { idUsuario: true, nombre: true, apellidoPaterno: true },
    orderBy: [{ nombre: 'asc' }, { apellidoPaterno: 'asc' }],
  });
  return usuarios.map(u => ({ id: u.idUsuario, nombre: `${u.nombre} ${u.apellidoPaterno}` }));
}