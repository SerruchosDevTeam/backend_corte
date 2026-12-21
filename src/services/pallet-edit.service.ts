import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { palletEditSchema } from '../schemas/pallet-edit.schema';
import { palletPermissions } from './pallet-permissions.service';
import { fechasEnvasado, guardarFechaEnvasado } from './pallet-fecha.service';

const include = {
  lote: { include: { tipoCerveza: true } },
  tipoEnvase: true,
  posicionActual: { include: { posicion: { include: { bodega: true } } } },
} satisfies Prisma.PalletInclude;

type EditablePallet = Prisma.PalletGetPayload<{ include: typeof include }>;
type EditInput = ReturnType<typeof palletEditSchema.parse>;
type StackItem = { idPallet: number; pallet: { tipoEnvase: { nombreEnvase: string } } };
type EnvaseRef = { nombreEnvase: string };
type PositionRef = { fila: string; columna: string };
type CervezaCatalogo = { idCerveza: number; nombreCerveza: string; vidaUtil: number; activo: boolean };
type EnvaseCatalogo = { idEnvase: number; nombreEnvase: string; cantidadMaxima: number; activo: boolean };

interface EditTargetContext {
  pallet: EditablePallet;
  palletsLote: EditablePallet[];
  fechas: Map<number, string>;
  input: EditInput;
}

interface CambiosContext {
  pallets: EditablePallet[];
  fechas: Map<number, string>;
  cerveza: CervezaCatalogo;
  envase: EnvaseCatalogo;
  input: EditInput;
}

interface UpdatePalletsContext extends EditTargetContext {
  actorId: number;
  cerveza: CervezaCatalogo;
}

interface AuditEditContext extends EditTargetContext {
  actorId: number;
  cerveza: CervezaCatalogo;
  envase: EnvaseCatalogo;
}

interface NotesUpdateContext {
  actorId: number;
  ids: number[];
  input: EditInput;
}

interface PalletRequest {
  actorId: number;
  id: number;
}

const CONFLICTO = 'El pallet cambió mientras lo editabas. Cierra y vuelve a abrir la edición para revisar los datos actuales.';
const CONFLICTO_NOTA = 'Una nota cambió mientras editabas. Cierra y vuelve a abrir la edición.';
const BODEGAS_EDITABLES = new Set(['PATIO', 'CAMARA_FRIO_1', 'CAMARA_FRIO_2']);
const ESTADOS_EDITABLES = new Set(['PATIO', 'EN_CAMARA', 'RESERVADO']);

const date = (value: Date) => value.toISOString().slice(0, 10);

function bodegaInfo(pallet: EditablePallet) {
  const bodega = pallet.posicionActual?.posicion.bodega;
  return { nombre: bodega?.nombre ?? '', tipo: bodega?.tipo ?? '' };
}

function posicionLabel(pallet: EditablePallet) {
  const pos = pallet.posicionActual?.posicion;
  return pos ? `${pos.fila}${pos.columna} · Nivel ${pos.nivel}` : '';
}

function effective(p: EditablePallet, fechas: Map<number, string>) {
  const bodega = bodegaInfo(p);
  return {
    id: p.idPallet,
    lote: p.lote.codigoLote,
    idCerveza: p.lote.idCerveza,
    idEnvase: p.idEnvase,
    cantidad: p.cantidadProductos,
    fechaEnvasado: fechas.get(p.idPallet)!,
    fechaIngreso: date(p.fechaIngreso),
    fechaVencimiento: date(p.fechaVencimiento),
    estado: p.estado,
    bodega: bodega.nombre,
    tipoBodega: bodega.tipo,
    posicion: posicionLabel(p),
  };
}

function revision(p: EditablePallet, fechas: Map<number, string>) {
  return createHash('sha256').update(JSON.stringify({
    ...effective(p, fechas),
    version: p.version,
    idPosicion: p.posicionActual?.idPosicion,
    cantidadUbicada: p.posicionActual?.cantidad,
  })).digest('hex');
}

function revisionLote(pallets: EditablePallet[], fechas: Map<number, string>) {
  const entries = pallets
    .map(p => [p.idPallet, revision(p, fechas)])
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function valorAnterior(values: (string | number)[]) {
  return new Set(values).size === 1 ? String(values[0]) : 'varios';
}

// Resume el antes y el después para el Registro de actividad. En una edición
// de lote, un campo con valores distintos entre pallets se muestra como «varios».
function cambiosEdicion(ctx: CambiosContext) {
  const { pallets, fechas, cerveza, envase, input } = ctx;
  const campos = [
    ['Cerveza', valorAnterior(pallets.map(p => p.lote.tipoCerveza.nombreCerveza)), cerveza.nombreCerveza],
    ['Envase', valorAnterior(pallets.map(p => p.tipoEnvase.nombreEnvase)), envase.nombreEnvase],
    ['Cantidad', valorAnterior(pallets.map(p => p.cantidadProductos)), String(input.cantidad)],
    ['Fecha de envase', valorAnterior(pallets.map(p => fechas.get(p.idPallet)!)), input.fechaEnvasado],
  ];
  return campos
    .filter(([, antes, despues]) => antes !== despues)
    .map(([campo, antes, despues]) => ({ campo, antes, despues }));
}

function editable(p: EditablePallet) {
  const tipo = p.posicionActual?.posicion.bodega.tipo;
  if (!tipo) return false;
  if (!BODEGAS_EDITABLES.has(tipo)) return false;
  return ESTADOS_EDITABLES.has(p.estado);
}

async function load(tx: Prisma.TransactionClient, req: PalletRequest) {
  const permissions = await palletPermissions(req.actorId, tx);
  if (!permissions.editar) throw new ServiceError('Tu cargo no tiene permiso para editar pallets.', 403);
  const pallet = await tx.pallet.findUnique({ where: { idPallet: req.id }, include });
  if (!pallet) throw new ServiceError('El pallet no existe.', 404);
  if (!editable(pallet)) {
    throw new ServiceError('Solo puedes editar pallets disponibles en Cámara, Patio o Bodega 2.', 409);
  }
  return pallet;
}

export async function getPalletEdit(actorId: number, id: number, client = prisma) {
  return client.$transaction(async tx => {
    const pallet = await load(tx, { actorId, id });
    const [cervezas, envases, palletsLote] = await Promise.all([
      tx.tipoCerveza.findMany({ where: { OR: [{ activo: true }, { idCerveza: pallet.lote.idCerveza }] }, orderBy: { nombreCerveza: 'asc' } }),
      tx.tipoEnvase.findMany({ where: { OR: [{ activo: true }, { idEnvase: pallet.idEnvase }] }, orderBy: { nombreEnvase: 'asc' } }),
      tx.pallet.findMany({ where: { idLote: pallet.idLote, estado: { notIn: ['ELIMINADO', 'DESARMADO'] } }, include }),
    ]);
    const fechas = await fechasEnvasado(tx, palletsLote);
    const notas = await tx.notaCalidad.findMany({
      where: { idPallet: { in: palletsLote.map(item => item.idPallet) } },
      select: { idNota: true, idPallet: true, contenido: true, fecha: true },
      orderBy: [{ fecha: 'desc' }, { idNota: 'desc' }],
    });
    return {
      pallet: { ...effective(pallet, fechas), revision: revision(pallet, fechas) },
      cervezas,
      envases,
      lote: {
        cantidadPallets: palletsLote.length,
        edicionMasivaDisponible: palletsLote.every(editable),
        revision: revisionLote(palletsLote, fechas),
      },
      notas: notas.map(nota => ({ ...nota, fecha: nota.fecha.toISOString() })),
    };
  });
}

function esLata(envase: EnvaseRef) {
  return envase.nombreEnvase.toLowerCase().includes('lata');
}

const RANGO_COLUMNAS = { lata: [0, 2], barril: [4, 5] } as const;
const COLS_FILA_D = { lata: [1, 2], barril: [2] } as const;

function esPosicionCompatible(position: PositionRef, envase: EnvaseRef) {
  const row = 'ABCD'.indexOf(position.fila);
  if (row < 0) return false;
  const col = Number(position.columna) - 1;
  if (col === 3) return true;
  const tipo = esLata(envase) ? 'lata' : 'barril';
  if (row === 3) return (COLS_FILA_D[tipo] as readonly number[]).includes(col);
  const [min, max] = RANGO_COLUMNAS[tipo];
  return col >= min && col <= max;
}

function violaApilamientoLatas(pallet: EditablePallet, envase: EnvaseRef, stack: StackItem[]) {
  const nivel = pallet.posicionActual!.posicion.nivel;
  const lata = esLata(envase);
  if (lata && nivel !== 1) return true;
  if (lata && stack.length > 1) return true;
  return stack.some(e => e.idPallet !== pallet.idPallet && esLata(e.pallet.tipoEnvase));
}

async function validatePackage(tx: Prisma.TransactionClient, p: EditablePallet, envase: EnvaseRef) {
  const position = p.posicionActual!.posicion;
  if (position.bodega.tipo !== 'CAMARA_FRIO_1') return;
  if (!esPosicionCompatible(position, envase)) {
    throw new ServiceError('Ese envase no corresponde a la posición actual. Reorganiza el pallet en una zona compatible antes de cambiarlo.', 400);
  }
  const stack = await tx.palletPosicion.findMany({
    where: { posicion: { idBodega: position.idBodega, fila: position.fila, columna: position.columna }, pallet: { estado: 'EN_CAMARA' } },
    include: { pallet: { include: { tipoEnvase: true } } },
  });
  if (violaApilamientoLatas(p, envase, stack)) {
    throw new ServiceError('El cambio de envase no respeta las reglas de apilamiento: las latas deben estar solas en nivel 1.', 400);
  }
}

function parseEditInput(raw: unknown): EditInput {
  const parsed = palletEditSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ServiceError(parsed.error.issues[0]?.message ?? 'Revisa los datos del pallet.', 400);
  }
  return parsed.data;
}

async function cargarPalletsObjetivo(tx: Prisma.TransactionClient, pallet: EditablePallet, input: EditInput) {
  if (input.alcance !== 'lote') return [pallet];
  return tx.pallet.findMany({
    where: { idLote: pallet.idLote, estado: { notIn: ['ELIMINADO', 'DESARMADO'] } },
    include,
  });
}

function validarRevisionPallet(ctx: EditTargetContext) {
  const { pallet, palletsLote, fechas, input } = ctx;
  if (!palletsLote.some(p => p.idPallet === pallet.idPallet)) {
    throw new ServiceError('El lote cambió. Vuelve a abrir la edición.', 409);
  }
  if (revision(pallet, fechas) !== input.revision) throw new ServiceError(CONFLICTO, 409);
}

function validarAlcanceLote(ctx: EditTargetContext) {
  const { pallet, palletsLote, fechas, input } = ctx;
  if (input.alcance === 'pallet') {
    if (input.idCerveza !== pallet.lote.idCerveza) {
      throw new ServiceError('La cerveza pertenece al lote. Selecciona la edición de todo el lote para cambiarla.', 400);
    }
    return;
  }
  const loteValido = palletsLote.every(editable) && revisionLote(palletsLote, fechas) === input.revisionLote;
  if (!loteValido) {
    throw new ServiceError('El lote cambió o contiene pallets no disponibles. Cierra y vuelve a abrir la edición.', 409);
  }
}

function validarCervezaSeleccionada(cerveza: CervezaCatalogo | null, ctx: EditTargetContext): CervezaCatalogo {
  if (!cerveza) throw new ServiceError('Selecciona una cerveza activa.', 400);
  if (!cerveza.activo && ctx.input.idCerveza !== ctx.pallet.lote.idCerveza) {
    throw new ServiceError('Selecciona una cerveza activa.', 400);
  }
  return cerveza;
}

function validarEnvaseSeleccionado(envase: EnvaseCatalogo | null, ctx: EditTargetContext): EnvaseCatalogo {
  if (!envase) throw new ServiceError('Selecciona un envase activo.', 400);
  if (!envase.activo && ctx.palletsLote.some(p => ctx.input.idEnvase !== p.idEnvase)) {
    throw new ServiceError('Selecciona un envase activo.', 400);
  }
  if (ctx.input.cantidad > envase.cantidadMaxima) {
    throw new ServiceError(`La cantidad debe estar entre 1 y ${envase.cantidadMaxima} para ${envase.nombreEnvase}.`, 400);
  }
  return envase;
}

async function validarCatalogos(tx: Prisma.TransactionClient, ctx: EditTargetContext) {
  const [cervezaRaw, envaseRaw] = await Promise.all([
    tx.tipoCerveza.findUnique({ where: { idCerveza: ctx.input.idCerveza } }),
    tx.tipoEnvase.findUnique({ where: { idEnvase: ctx.input.idEnvase } }),
  ]);
  const cerveza = validarCervezaSeleccionada(cervezaRaw, ctx);
  const envase = validarEnvaseSeleccionado(envaseRaw, ctx);
  for (const target of ctx.palletsLote) await validatePackage(tx, target, envase);
  return { cerveza, envase };
}

function calcularVencimiento(target: EditablePallet, ctx: UpdatePalletsContext) {
  if (ctx.input.idCerveza !== ctx.pallet.lote.idCerveza) {
    const vencimiento = new Date(`${ctx.input.fechaEnvasado}T00:00:00Z`);
    vencimiento.setUTCDate(vencimiento.getUTCDate() + ctx.cerveza.vidaUtil);
    return vencimiento;
  }
  const fechaAnterior = ctx.fechas.get(target.idPallet)!;
  const vencimiento = new Date(target.fechaVencimiento);
  const delta = Date.parse(ctx.input.fechaEnvasado) - Date.parse(fechaAnterior);
  vencimiento.setTime(vencimiento.getTime() + delta);
  return vencimiento;
}

async function actualizarPalletIndividual(tx: Prisma.TransactionClient, target: EditablePallet, ctx: UpdatePalletsContext) {
  const fechaAnterior = ctx.fechas.get(target.idPallet)!;
  const cambioCerveza = ctx.input.idCerveza !== ctx.pallet.lote.idCerveza;
  const cambioFecha = fechaAnterior !== ctx.input.fechaEnvasado;
  if (cambioFecha) await guardarFechaEnvasado(tx, ctx.actorId, target.idPallet, ctx.input.fechaEnvasado);
  const data: Prisma.PalletUncheckedUpdateManyInput = {
    idEnvase: ctx.input.idEnvase,
    cantidadProductos: ctx.input.cantidad,
    version: { increment: 1 },
  };
  if (cambioCerveza || cambioFecha) data.fechaVencimiento = calcularVencimiento(target, ctx);
  // CA-09: el bloqueo vive en la BD; si otra edición subió la versión, no se actualiza ninguna fila.
  const bloqueo = await tx.pallet.updateMany({ where: { idPallet: target.idPallet, version: target.version }, data });
  if (bloqueo.count !== 1) throw new ServiceError(CONFLICTO, 409);
}

async function actualizarPalletsYPosiciones(tx: Prisma.TransactionClient, ctx: UpdatePalletsContext) {
  // La cerveza pertenece al lote: un cambio se refleja en todos sus pallets.
  if (ctx.input.idCerveza !== ctx.pallet.lote.idCerveza) {
    await tx.lote.update({ where: { idLote: ctx.pallet.idLote }, data: { idCerveza: ctx.input.idCerveza } });
  }
  for (const target of ctx.palletsLote) await actualizarPalletIndividual(tx, target, ctx);
  const ids = ctx.palletsLote.map(p => p.idPallet);
  const positions = await tx.palletPosicion.updateMany({ where: { idPallet: { in: ids } }, data: { cantidad: ctx.input.cantidad } });
  if (positions.count !== ids.length) throw new ServiceError('Cambió la ubicación de un pallet; vuelve a abrir la edición.', 409);
  return ids;
}

function notaCoincide(
  actual: { idPallet: number; contenido: string } | undefined,
  cambio: EditInput['notas'][number],
  idsPallet: Set<number>,
) {
  if (!actual) return false;
  if (actual.idPallet !== cambio.idPallet) return false;
  if (!idsPallet.has(actual.idPallet)) return false;
  return actual.contenido === cambio.contenidoOriginal;
}

async function actualizarNotasExistentes(tx: Prisma.TransactionClient, ctx: NotesUpdateContext) {
  const { ids, input } = ctx;
  const notasActuales = await tx.notaCalidad.findMany({ where: { idNota: { in: input.notas.map(n => n.idNota) } } });
  const idsPallet = new Set(ids);
  for (const cambio of input.notas) {
    const actual = notasActuales.find(nota => nota.idNota === cambio.idNota);
    if (!notaCoincide(actual, cambio, idsPallet)) throw new ServiceError(CONFLICTO_NOTA, 409);
    const bloqueo = await tx.notaCalidad.updateMany({
      where: { idNota: cambio.idNota, version: actual!.version },
      data: { contenido: cambio.contenido, version: { increment: 1 } },
    });
    if (bloqueo.count !== 1) throw new ServiceError(CONFLICTO_NOTA, 409);
  }
}

async function actualizarNotas(tx: Prisma.TransactionClient, ctx: NotesUpdateContext) {
  if (ctx.input.notas.length) await actualizarNotasExistentes(tx, ctx);
  if (ctx.input.nota) {
    await tx.notaCalidad.createMany({
      data: ctx.ids.map(idPallet => ({ idPallet, idUsuario: ctx.actorId, contenido: ctx.input.nota, fecha: new Date() })),
    });
  }
}

async function registrarAuditoriaEdicion(tx: Prisma.TransactionClient, ctx: AuditEditContext) {
  const { actorId, pallet, palletsLote, fechas, cerveza, envase, input } = ctx;
  const cambios = cambiosEdicion({ pallets: palletsLote, fechas, cerveza, envase, input });
  const hayCambios = cambios.length > 0 || Boolean(input.nota) || input.notas.length > 0;
  if (!hayCambios) return;
  await tx.auditoria.create({
    data: {
      idUsuario: actorId,
      idEntidad: pallet.idPallet,
      entidad: 'pallet',
      accion: 'EDITAR',
      fechaHora: new Date(),
      detalle: JSON.stringify({
        lote: pallet.lote.codigoLote,
        estilo: cerveza.nombreCerveza,
        envase: envase.nombreEnvase,
        cantidad: input.cantidad,
        alcance: input.alcance,
        pallets: palletsLote.length,
        cambios,
        notasModificadas: input.notas.length,
        nota: !!input.nota,
        notas: input.notas.map(n => ({ idNota: n.idNota, idPallet: n.idPallet, antes: n.contenidoOriginal, despues: n.contenido })),
      }),
    },
  });
}

export async function editPallet(actorId: number, id: number, raw: unknown, client = prisma) {
  const input = parseEditInput(raw);
  return client.$transaction(async tx => {
    const pallet = await load(tx, { actorId, id });
    const palletsLote = await cargarPalletsObjetivo(tx, pallet, input);
    const fechas = await fechasEnvasado(tx, palletsLote);
    const targetCtx: EditTargetContext = { pallet, palletsLote, fechas, input };
    validarRevisionPallet(targetCtx);
    validarAlcanceLote(targetCtx);
    const { cerveza, envase } = await validarCatalogos(tx, targetCtx);
    const ids = await actualizarPalletsYPosiciones(tx, { ...targetCtx, actorId, cerveza });
    await actualizarNotas(tx, { actorId, ids, input });
    await registrarAuditoriaEdicion(tx, { ...targetCtx, actorId, cerveza, envase });
    return { guardado: true, ids };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
}
