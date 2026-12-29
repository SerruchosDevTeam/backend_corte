import crypto from 'node:crypto';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { registrarAuditoria } from './auditoria.service';
import type { CargoCreateInput, CargoPermisosUpdateInput } from '../schemas/config.schema';

export interface PermisoItem {
  idPermiso: number;
  nombrePermiso: string;
  descripcion: string | null;
}

export interface CargoPermisosItem {
  idTipoUsuario: number;
  nombreTipo: string;
  esJefePlanta: boolean;
  permisosIds: number[];
  usuariosCount: number;
  usuariosAfectados?: number;
}

export interface PermisosMatrixResponse {
  permisos: PermisoItem[];
  cargos: CargoPermisosItem[];
}

const PERMISOS_BASE: Array<{ nombrePermiso: string; descripcion: string }> = [
  { nombrePermiso: 'Consultar inventario', descripcion: 'Consultar existencias en Cámara, Patio y Bodega 2.' },
  { nombrePermiso: 'Ver cámara y alertas', descripcion: 'Acceder al Gemelo Digital 2D, Organizar y Alertas FIFO.' },
  { nombrePermiso: 'Registrar ingresos', descripcion: 'Registrar nuevos ingresos de pallets en Patio y mover pallets en cámara.' },
  { nombrePermiso: 'Registrar despachos', descripcion: 'Registrar despachos de pallets desde Cámara de frío.' },
  { nombrePermiso: 'Editar y eliminar pallets', descripcion: 'Editar datos de pallets o lotes y dar de baja pallets en Patio.' },
  { nombrePermiso: 'Traspasar entre bodegas', descripcion: 'Realizar traspasos entre Cámara de frío, Patio y Bodega 2.' },
  { nombrePermiso: 'Administrar usuarios', descripcion: 'Crear, editar y activar o desactivar cuentas de usuario.' },
  { nombrePermiso: 'Configuración', descripcion: 'Administrar catálogos, alertas, actividad y permisos de usuarios.' },
];

const PERMISOS_LEGADO_SPLIT: Array<{ antiguo: string; nuevos: string[] }> = [
  { antiguo: 'Ingresos y despachos', nuevos: ['Registrar ingresos', 'Registrar despachos'] },
  { antiguo: 'Editar y traspasar pallets', nuevos: ['Editar y eliminar pallets', 'Traspasar entre bodegas'] },
];

const PERMISOS_OBLIGATORIOS_JEFE = new Set(['Administrar usuarios', 'Configuración']);

const esNombreJefePlanta = (nombre: string): boolean =>
  nombre.trim().toLowerCase() === 'jefe de planta';

const esNombreCalidad = (nombre: string): boolean => {
  const n = nombre.trim().toLowerCase();
  return n === 'encargado de calidad' || n === 'calidad';
};

function permisosPorDefectoCargo(nombreTipo: string, todos: PermisoItem[]): number[] {
  if (esNombreJefePlanta(nombreTipo)) return todos.map(p => p.idPermiso);
  if (esNombreCalidad(nombreTipo)) {
    return todos
      .filter(p => !PERMISOS_OBLIGATORIOS_JEFE.has(p.nombrePermiso))
      .map(p => p.idPermiso);
  }
  const basicos = new Set([
    'Consultar inventario',
    'Ver cámara y alertas',
    'Registrar ingresos',
    'Registrar despachos',
  ]);
  return todos.filter(p => basicos.has(p.nombrePermiso)).map(p => p.idPermiso);
}

/** Garantiza que el catálogo base de permisos (separados) y sus asignaciones existan en BD. */
async function asegurarPermisosBase(): Promise<PermisoItem[]> {
  for (const item of PERMISOS_BASE) {
    await prisma.permiso.upsert({
      where: { nombrePermiso: item.nombrePermiso },
      create: item,
      update: { descripcion: item.descripcion },
    });
  }

  // Migrar permisos compuestos anteriores a sus equivalentes separados preservando asignaciones.
  for (const split of PERMISOS_LEGADO_SPLIT) {
    const legacy = await prisma.permiso.findUnique({
      where: { nombrePermiso: split.antiguo },
      include: { tiposUsuarios: { select: { idTipoUsuario: true } } },
    });
    if (!legacy) continue;
    const reemplazos = await prisma.permiso.findMany({
      where: { nombrePermiso: { in: split.nuevos } },
      select: { idPermiso: true },
    });
    if (legacy.tiposUsuarios.length > 0 && reemplazos.length > 0) {
      const data: Array<{ idTipoUsuario: number; idPermiso: number }> = [];
      for (const link of legacy.tiposUsuarios) {
        for (const r of reemplazos) {
          data.push({ idTipoUsuario: link.idTipoUsuario, idPermiso: r.idPermiso });
        }
      }
      await prisma.tipoUsuarioPermiso.createMany({ data, skipDuplicates: true });
    }
    await prisma.permiso.delete({ where: { idPermiso: legacy.idPermiso } });
  }

  const ordenBase = new Map(PERMISOS_BASE.map((p, idx) => [p.nombrePermiso, idx]));
  const permisosRaw = await prisma.permiso.findMany({ orderBy: { idPermiso: 'asc' } });
  const permisos = [...permisosRaw].sort(
    (a, b) => (ordenBase.get(a.nombrePermiso) ?? 999) - (ordenBase.get(b.nombrePermiso) ?? 999),
  );

  const asignacionesCount = await prisma.tipoUsuarioPermiso.count();
  if (asignacionesCount === 0 && permisos.length > 0) {
    const cargos = await prisma.tipoUsuario.findMany({ orderBy: { idTipoUsuario: 'asc' } });
    const data: Array<{ idTipoUsuario: number; idPermiso: number }> = [];
    for (const cargo of cargos) {
      for (const idPermiso of permisosPorDefectoCargo(cargo.nombreTipo, permisos)) {
        data.push({ idTipoUsuario: cargo.idTipoUsuario, idPermiso });
      }
    }
    if (data.length > 0) {
      await prisma.tipoUsuarioPermiso.createMany({ data, skipDuplicates: true });
    }
  }
  return permisos;
}

function mapCargoRow(row: {
  idTipoUsuario: number;
  nombreTipo: string;
  permisos: Array<{ idPermiso: number }>;
  _count: { usuarios: number };
}): CargoPermisosItem {
  return {
    idTipoUsuario: row.idTipoUsuario,
    nombreTipo: row.nombreTipo,
    esJefePlanta: esNombreJefePlanta(row.nombreTipo),
    permisosIds: row.permisos.map(p => p.idPermiso).sort((a, b) => a - b),
    usuariosCount: row._count.usuarios,
  };
}

export function calcularVersionPermisos(nombreTipo: string, permisos: string[]): string {
  const clave = `${nombreTipo.trim().toLowerCase()}|${[...permisos].sort().join(',')}`;
  return crypto.createHash('sha256').update(clave).digest('hex').slice(0, 16);
}

/** Devuelve los nombres de permisos vigentes para un cargo, inicializando los base si aún no existen. */
export async function obtenerPermisosDeCargo(
  idTipoUsuario: number,
  nombreTipo: string,
): Promise<{ permisos: string[]; permisosVersion: string }> {
  await asegurarPermisosBase();
  const rows = await prisma.tipoUsuarioPermiso.findMany({
    where: { idTipoUsuario },
    include: { permiso: { select: { nombrePermiso: true } } },
  });
  const permisos = rows.map(r => r.permiso.nombrePermiso).sort();
  return {
    permisos,
    permisosVersion: calcularVersionPermisos(nombreTipo, permisos),
  };
}

/** Lectura no invasiva de permisos asignados en BD; devuelve null si la tabla no está inicializada o en mocks unitarios. */
export async function leerPermisosCargoSiExisten(idTipoUsuario: number): Promise<Set<string> | null> {
  try {
    if (!prisma.tipoUsuarioPermiso?.findMany || !prisma.permiso?.count) return null;
    const totalPermisos = await prisma.permiso.count();
    if (totalPermisos === 0) return null;
    const rows = await prisma.tipoUsuarioPermiso.findMany({
      where: { idTipoUsuario },
      include: { permiso: { select: { nombrePermiso: true } } },
    });
    return new Set(rows.map(r => r.permiso.nombrePermiso));
  } catch {
    return null;
  }
}

export async function listPermisosCargos(): Promise<PermisosMatrixResponse> {
  const permisos = await asegurarPermisosBase();
  const cargos = await prisma.tipoUsuario.findMany({
    include: {
      permisos: { select: { idPermiso: true } },
      _count: { select: { usuarios: true } },
    },
    orderBy: { idTipoUsuario: 'asc' },
  });

  // Mantener Jefe de Planta primero y el resto ordenado alfabéticamente.
  const ordenados = [...cargos].sort((a, b) => {
    const aJefe = esNombreJefePlanta(a.nombreTipo) ? 0 : 1;
    const bJefe = esNombreJefePlanta(b.nombreTipo) ? 0 : 1;
    if (aJefe !== bJefe) return aJefe - bJefe;
    return a.nombreTipo.localeCompare(b.nombreTipo, 'es');
  });

  return { permisos, cargos: ordenados.map(mapCargoRow) };
}

export async function createCargo(actorId: number, input: CargoCreateInput): Promise<CargoPermisosItem> {
  const permisosCatalogo = await asegurarPermisosBase();
  const idsUnicos = Array.from(new Set(input.permisosIds));
  const idsValidos = new Set(permisosCatalogo.map(p => p.idPermiso));
  if (idsUnicos.some(id => !idsValidos.has(id))) {
    throw new ServiceError('Uno o más permisos seleccionados no existen.', 400);
  }

  return prisma.$transaction(async tx => {
    const created = await tx.tipoUsuario.create({
      data: { nombreTipo: input.nombreTipo.trim() },
    });
    if (idsUnicos.length > 0) {
      await tx.tipoUsuarioPermiso.createMany({
        data: idsUnicos.map(idPermiso => ({ idTipoUsuario: created.idTipoUsuario, idPermiso })),
      });
    }
    const nombres = permisosCatalogo.filter(p => idsUnicos.includes(p.idPermiso)).map(p => p.nombrePermiso);
    await registrarAuditoria(tx, {
      idUsuario: actorId,
      idEntidad: created.idTipoUsuario,
      entidad: 'tipo_usuario',
      accion: 'CREAR_CARGO',
      antes: null,
      despues: `${created.nombreTipo} (${nombres.join(', ') || 'Sin permisos'})`,
      motivo: `Nuevo cargo creado desde Configuración: ${created.nombreTipo}`,
    });

    return {
      idTipoUsuario: created.idTipoUsuario,
      nombreTipo: created.nombreTipo,
      esJefePlanta: esNombreJefePlanta(created.nombreTipo),
      permisosIds: [...idsUnicos].sort((a, b) => a - b),
      usuariosCount: 0,
    };
  });
}

export async function updateCargoPermisos(
  actorId: number,
  idTipoUsuario: number,
  input: CargoPermisosUpdateInput,
): Promise<CargoPermisosItem> {
  const permisosCatalogo = await asegurarPermisosBase();
  const idsUnicos = Array.from(new Set(input.permisosIds));
  const permisoPorId = new Map(permisosCatalogo.map(p => [p.idPermiso, p]));
  if (idsUnicos.some(id => !permisoPorId.has(id))) {
    throw new ServiceError('Uno o más permisos seleccionados no existen.', 400);
  }

  return prisma.$transaction(async tx => {
    const actual = await tx.tipoUsuario.findUnique({
      where: { idTipoUsuario },
      include: {
        permisos: { select: { idPermiso: true } },
        _count: { select: { usuarios: true } },
      },
    });
    if (!actual) throw new ServiceError('El cargo ya no existe. Actualice la página.', 404);

    const esJefe = esNombreJefePlanta(actual.nombreTipo);
    if (esJefe) {
      if (input.nombreTipo !== undefined && !esNombreJefePlanta(input.nombreTipo)) {
        throw new ServiceError('No se puede renombrar el cargo Jefe de Planta.', 400);
      }
      const nombresElegidos = new Set(idsUnicos.map(id => permisoPorId.get(id)!.nombrePermiso));
      for (const reqPerm of PERMISOS_OBLIGATORIOS_JEFE) {
        const existeEnCatalogo = permisosCatalogo.some(p => p.nombrePermiso === reqPerm);
        if (existeEnCatalogo && !nombresElegidos.has(reqPerm)) {
          throw new ServiceError(`El cargo Jefe de Planta debe conservar el permiso «${reqPerm}».`, 400);
        }
      }
    }

    const nombreFinal = !esJefe && input.nombreTipo !== undefined ? input.nombreTipo.trim() : actual.nombreTipo;
    if (nombreFinal !== actual.nombreTipo) {
      await tx.tipoUsuario.update({
        where: { idTipoUsuario },
        data: { nombreTipo: nombreFinal },
      });
    }

    await tx.tipoUsuarioPermiso.deleteMany({ where: { idTipoUsuario } });
    if (idsUnicos.length > 0) {
      await tx.tipoUsuarioPermiso.createMany({
        data: idsUnicos.map(idPermiso => ({ idTipoUsuario, idPermiso })),
      });
    }

    const antesNombres = actual.permisos.map(p => permisoPorId.get(p.idPermiso)?.nombrePermiso).filter(Boolean);
    const despuesNombres = idsUnicos.map(id => permisoPorId.get(id)?.nombrePermiso).filter(Boolean);
    await registrarAuditoria(tx, {
      idUsuario: actorId,
      idEntidad: idTipoUsuario,
      entidad: 'tipo_usuario',
      accion: 'ACTUALIZAR_PERMISOS_CARGO',
      antes: `${actual.nombreTipo}: ${antesNombres.join(', ') || 'Sin permisos'}`,
      despues: `${nombreFinal}: ${despuesNombres.join(', ') || 'Sin permisos'}`,
      motivo: `Permisos actualizados desde Configuración para ${nombreFinal}`,
    });

    return {
      idTipoUsuario,
      nombreTipo: nombreFinal,
      esJefePlanta: esJefe,
      permisosIds: [...idsUnicos].sort((a, b) => a - b),
      usuariosCount: actual._count.usuarios,
      usuariosAfectados: actual._count.usuarios,
    };
  });
}
