import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ServiceError } from '../lib/service-error';
import { mapEnvaseToFrontend } from '../lib/mappers';
import { hoyChileIso } from '../lib/organizacion-motor';
import { validarDestino } from './pallet-operations.service';

export interface CreatePalletInput {
  cantidadCajas: number | string;
  codigoLoteNuevo: string;
  fechaProducida: string;
  estilo: string;
  envase: string;
  posicion: { row: number | string; col: number | string; nivel?: number | string };
  notaCalidad?: string;
}

interface PosicionValidada {
  row: number;
  col: number;
  nivel: number;
  fila: string;
  columna: string;
}

interface CatalogosIngreso {
  cerveza: { idCerveza: number; nombreCerveza: string; vidaUtil: number };
  envase: { idEnvase: number; nombreEnvase: string };
}

interface DatosIngresoValidados {
  actorId: number;
  cantidad: number;
  codigoLote: string;
  fechaProducida: Date;
  esLata: boolean;
  posicion: PosicionValidada;
  notaCalidad?: string;
  catalogos: CatalogosIngreso;
}

type OcupadoTorre = Prisma.PalletPosicionGetPayload<{
  include: { posicion: true; pallet: { include: { tipoEnvase: true } } };
}>;

type PalletListado = Prisma.PalletGetPayload<{
  include: {
    lote: { include: { tipoCerveza: true } };
    posicionActual: { include: { posicion: true } };
  };
}>;

interface ShiftTowerContext {
  actorId: number;
  ocupados: OcupadoTorre[];
  nivel: number;
  porNivel: Map<number, number>;
  ahora: Date;
}

interface PersistirRegistrosContext {
  datos: DatosIngresoValidados;
  idPallet: number;
  idPosicion: number;
  ahora: Date;
  movimientos: Prisma.MovimientoCreateManyInput[];
}

const FILAS_CAMARA = ['A', 'B', 'C', 'D'];
const ERROR_DATOS_INGRESO = 'Revise el lote, la fecha, la posición y la nota del ingreso.';
const ERROR_CANTIDAD = 'La cantidad debe ser un entero entre 1 y 60.';

const DIA_MS = 86_400_000;

function calcularEstadoFifo(fechaVencimiento: Date): 'Crítico' | 'Preventivo' | 'Óptimo' {
  const hoy = Date.parse(hoyChileIso());
  const venc = Date.parse(fechaVencimiento.toISOString().slice(0, 10));
  const diasParaVencer = (venc - hoy) / DIA_MS;
  if (diasParaVencer <= 7) return 'Crítico';
  if (diasParaVencer <= 14) return 'Preventivo';
  return 'Óptimo';
}

function formatearIngreso(pallet: PalletListado) {
  const posicionData = pallet.posicionActual?.posicion;
  return {
    id: pallet.idPallet,
    lote: pallet.lote?.codigoLote ?? 'S/L',
    estilo: pallet.lote?.tipoCerveza?.nombreCerveza ?? 'Desconocido',
    fechaIngreso: pallet.fechaIngreso.toISOString().split('T')[0],
    cajas: pallet.cantidadProductos,
    fifo: calcularEstadoFifo(pallet.fechaVencimiento),
    posicion: posicionData ? `${posicionData.fila}${posicionData.columna}` : 'P-END',
  };
}

export async function listIngresos() {
  const palletsBd = await prisma.pallet.findMany({
    where: { estado: 'EN_CAMARA' },
    include: {
      lote: { include: { tipoCerveza: true } },
      posicionActual: { include: { posicion: true } },
    },
    orderBy: { fechaIngreso: 'desc' },
  });
  return palletsBd.map(formatearIngreso);
}

function normalizar(valor: string) {
  return valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function esFormatoNumericoValido(input: CreatePalletInput) {
  const raw = input.cantidadCajas;
  if (typeof raw === 'number') return true;
  if (typeof raw === 'string') return /^\d+$/.test(raw);
  return false;
}

function estaEnRango(rango: { valor: number; min: number; max: number }) {
  return rango.valor >= rango.min && rango.valor <= rango.max;
}

function validarCantidadIngreso(input: CreatePalletInput) {
  if (!esFormatoNumericoValido(input)) throw new ServiceError(ERROR_CANTIDAD, 400);
  const cantidad = Number(input.cantidadCajas);
  if (!Number.isInteger(cantidad) || !estaEnRango({ valor: cantidad, min: 1, max: 60 })) {
    throw new ServiceError(ERROR_CANTIDAD, 400);
  }
  return cantidad;
}

function validarNotaIngreso(input: CreatePalletInput) {
  if (input.notaCalidad === undefined) return;
  if (typeof input.notaCalidad !== 'string') throw new ServiceError(ERROR_DATOS_INGRESO, 400);
  if (input.notaCalidad.length > 2000) throw new ServiceError(ERROR_DATOS_INGRESO, 400);
}

function validarCodigoLote(input: CreatePalletInput) {
  if (typeof input.codigoLoteNuevo !== 'string') throw new ServiceError(ERROR_DATOS_INGRESO, 400);
  const codigo = input.codigoLoteNuevo.trim();
  if (!codigo) throw new ServiceError(ERROR_DATOS_INGRESO, 400);
  if (input.codigoLoteNuevo.length > 50) throw new ServiceError(ERROR_DATOS_INGRESO, 400);
  return codigo;
}

function validarFechaProducida(input: CreatePalletInput) {
  const fecha = new Date(input.fechaProducida);
  if (!Number.isFinite(fecha.getTime())) throw new ServiceError(ERROR_DATOS_INGRESO, 400);
  return fecha;
}

function validarCoordenadasBase(input: CreatePalletInput) {
  const row = Number(input.posicion?.row);
  const col = Number(input.posicion?.col);
  const nivel = Number(input.posicion?.nivel ?? 1);
  if (![row, col, nivel].every(Number.isInteger)) throw new ServiceError(ERROR_DATOS_INGRESO, 400);
  return { row, col, nivel };
}

function validarRangoPosicion(coords: { row: number; col: number; nivel: number }) {
  const fila = FILAS_CAMARA[coords.row];
  if (!fila) throw new ServiceError('La posición no es válida.', 400);
  if (!estaEnRango({ valor: coords.col, min: 0, max: 5 })) throw new ServiceError('La posición no es válida.', 400);
  if (!estaEnRango({ valor: coords.nivel, min: 1, max: 4 })) throw new ServiceError('La posición no es válida.', 400);
  return fila;
}

function validarPosicionCamara(coords: { row: number; col: number; nivel: number }, envase: { nombre: 'lata' | 'barril' }): PosicionValidada {
  const fila = validarRangoPosicion(coords);
  if (envase.nombre === 'lata' && coords.nivel !== 1) {
    throw new ServiceError('Las latas solo pueden ocupar el primer nivel.', 400);
  }
  return { ...coords, fila, columna: String(coords.col + 1) };
}

function parsearTipoEnvase(input: CreatePalletInput): 'lata' | 'barril' {
  const nombreEnvase = normalizar(String(input.envase));
  if (nombreEnvase !== 'lata' && nombreEnvase !== 'barril') {
    throw new ServiceError('Tipo de envase inválido.', 400);
  }
  return nombreEnvase;
}

async function buscarCatalogos(db: PrismaClient, input: CreatePalletInput, tipoEnvase: { nombre: 'lata' | 'barril' }): Promise<CatalogosIngreso> {
  const nombreEstilo = normalizar(String(input.estilo));
  const [cervezas, envases] = await Promise.all([
    db.tipoCerveza.findMany({ where: { activo: true }, select: { idCerveza: true, nombreCerveza: true, vidaUtil: true } }),
    db.tipoEnvase.findMany({ where: { activo: true }, select: { idEnvase: true, nombreEnvase: true } }),
  ]);
  const cerveza = cervezas.find(c => normalizar(c.nombreCerveza) === nombreEstilo);
  const envase = envases.find(e => normalizar(e.nombreEnvase).includes(tipoEnvase.nombre));
  if (!cerveza || !envase) throw new ServiceError('Estilo o tipo de envase no encontrado', 400);
  return { cerveza, envase };
}

async function desplazarTorre(tx: Prisma.TransactionClient, ctx: ShiftTowerContext) {
  const movimientos: Prisma.MovimientoCreateManyInput[] = [];
  for (const ocupado of ctx.ocupados.slice().reverse()) {
    if (ocupado.posicion.nivel < ctx.nivel) continue;
    const destino = ctx.porNivel.get(ocupado.posicion.nivel + 1);
    if (destino === undefined) throw new ServiceError('No hay espacio para desplazar la torre.', 409);
    await tx.palletPosicion.update({ where: { idPallet: ocupado.idPallet }, data: { idPosicion: destino } });
    movimientos.push({
      idUsuario: ctx.actorId,
      idPallet: ocupado.idPallet,
      idPosicionOrigen: ocupado.idPosicion,
      idPosicionDestino: destino,
      fechaMovimiento: ctx.ahora,
      cantidad: ocupado.cantidad,
    });
  }
  return movimientos;
}

async function obtenerOCrearLote(tx: Prisma.TransactionClient, datos: DatosIngresoValidados) {
  // Un lote existente conserva su cerveza y fecha de envasado; el envase puede cambiar por pallet.
  const lote = await tx.lote.upsert({
    where: { codigoLote: datos.codigoLote },
    update: {},
    create: {
      codigoLote: datos.codigoLote,
      fechaProducida: datos.fechaProducida,
      idCerveza: datos.catalogos.cerveza.idCerveza,
    },
  });
  if (lote.idCerveza !== datos.catalogos.cerveza.idCerveza) {
    throw new ServiceError('Ese ID de lote ya existe con otro tipo de cerveza. Selecciona la cerveza del lote existente.', 409);
  }
  return lote;
}

async function verificarActorYCamara(tx: Prisma.TransactionClient, datos: DatosIngresoValidados) {
  const actor = await tx.usuario.findUnique({ where: { idUsuario: datos.actorId }, select: { estado: true } });
  if (!actor?.estado) throw new ServiceError('La cuenta no está activa.', 403);
  const bodega = await tx.bodega.findFirst({ where: { tipo: 'CAMARA_FRIO_1' }, select: { idBodega: true } });
  if (!bodega) throw new ServiceError('Cámara principal no encontrada.', 404);
  return bodega;
}

async function cargarCeldaYValidarDestino(tx: Prisma.TransactionClient, datos: DatosIngresoValidados) {
  const bodega = await verificarActorYCamara(tx, datos);
  const celda = { idBodega: bodega.idBodega, fila: datos.posicion.fila, columna: datos.posicion.columna };
  const [posiciones, ocupados] = await Promise.all([
    tx.posicion.findMany({ where: celda }),
    tx.palletPosicion.findMany({
      where: { posicion: celda },
      include: { posicion: true, pallet: { include: { tipoEnvase: true } } },
      orderBy: { posicion: { nivel: 'asc' } },
    }),
  ]);
  const nivelesOcupados = ocupados.map(p => ({
    lata: mapEnvaseToFrontend(p.pallet.tipoEnvase.nombreEnvase) === 'Lata',
    nivel: p.posicion.nivel,
  }));
  validarDestino(datos.esLata, datos.posicion, nivelesOcupados, posiciones.length);
  const porNivel = new Map(posiciones.map(p => [p.nivel, p.idPosicion]));
  const idPosicion = porNivel.get(datos.posicion.nivel);
  if (idPosicion === undefined) throw new ServiceError('La posición seleccionada no existe.', 400);
  return { idPosicion, porNivel, ocupados };
}

async function guardarPosicionNotaYMovimientos(tx: Prisma.TransactionClient, ctx: PersistirRegistrosContext) {
  const { datos, idPallet, idPosicion, ahora, movimientos } = ctx;
  await tx.palletPosicion.create({
    data: { idPallet, idPosicion, cantidad: datos.cantidad, fechaIngreso: ahora },
  });
  const nota = datos.notaCalidad?.trim();
  if (nota) {
    await tx.notaCalidad.create({
      data: { idPallet, idUsuario: datos.actorId, fecha: ahora, contenido: nota },
    });
  }
  movimientos.push({
    idUsuario: datos.actorId, idPallet, idPosicionDestino: idPosicion, fechaMovimiento: ahora, cantidad: datos.cantidad,
  });
  await tx.movimiento.createMany({ data: movimientos });
}

function calcularVencimiento(lote: { fechaProducida: Date }, cerveza: { vidaUtil: number }) {
  const fechaVencimiento = new Date(lote.fechaProducida);
  fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + cerveza.vidaUtil);
  return fechaVencimiento;
}

function construirPalletIngreso(datos: DatosIngresoValidados, lote: { idLote: number; fechaProducida: Date }, ahora: Date) {
  return {
    cantidadProductos: datos.cantidad,
    fechaVencimiento: calcularVencimiento(lote, datos.catalogos.cerveza),
    fechaCreacion: ahora,
    fechaIngreso: ahora,
    estado: 'EN_CAMARA' as const,
    tipoEnvase: { connect: { idEnvase: datos.catalogos.envase.idEnvase } },
    lote: { connect: { idLote: lote.idLote } },
  };
}

async function persistirPalletEnCamara(tx: Prisma.TransactionClient, datos: DatosIngresoValidados) {
  const { idPosicion, porNivel, ocupados } = await cargarCeldaYValidarDestino(tx, datos);
  const lote = await obtenerOCrearLote(tx, datos);
  const ahora = new Date();
  const movimientos = await desplazarTorre(tx, {
    actorId: datos.actorId, ocupados, nivel: datos.posicion.nivel, porNivel, ahora,
  });
  const pallet = await tx.pallet.create({ data: construirPalletIngreso(datos, lote, ahora) });
  await guardarPosicionNotaYMovimientos(tx, { datos, idPallet: pallet.idPallet, idPosicion, ahora, movimientos });
  return pallet;
}

export async function createPallet(input: CreatePalletInput, actorId?: number, db: PrismaClient = prisma) {
  const cantidad = validarCantidadIngreso(input);
  if (!actorId) throw new ServiceError('Inicie sesión para registrar un ingreso.', 401);
  const coords = validarCoordenadasBase(input);
  const fechaProducida = validarFechaProducida(input);
  const codigoLote = validarCodigoLote(input);
  validarNotaIngreso(input);
  const nombreEnvase = parsearTipoEnvase(input);
  const catalogos = await buscarCatalogos(db, input, { nombre: nombreEnvase });
  const posicion = validarPosicionCamara(coords, { nombre: nombreEnvase });
  const datos: DatosIngresoValidados = {
    actorId, cantidad, codigoLote, fechaProducida, esLata: nombreEnvase === 'lata', posicion, notaCalidad: input.notaCalidad, catalogos,
  };
  return db.$transaction(tx => persistirPalletEnCamara(tx, datos), {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  });
}
