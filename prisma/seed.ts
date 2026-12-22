import { PrismaClient, EstadoPallet, TipoBodega } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

type EstiloKey = 'lager' | 'ipa' | 'ambar' | 'stout' | 'kombucha';
type EnvaseKey = 'barrilEuro' | 'barrilSlim' | 'cajaLatas' | 'petainer';

interface LoteSpec {
  codigo: string;
  estilo: EstiloKey;
  horasDesde: number;
}

interface PalletSeedSpec {
  lote: string;
  envase: EnvaseKey;
  cantidad: number;
  estado: EstadoPallet;
  fila: string;
  columna: string;
  nivel: number;
  horasVencimiento: number;
}

interface LoteCreado {
  idLote: number;
  fechaProducida: Date;
}

interface CatalogosSeed {
  estilos: Record<EstiloKey, { idCerveza: number }>;
  envases: Record<EnvaseKey, { idEnvase: number }>;
}

const NIVELES_CAMARA: Record<string, number> = {
  'A-1': 1, 'A-2': 1, 'A-3': 1,
  'B-1': 1, 'B-2': 1, 'B-3': 1,
  'C-1': 1, 'C-2': 1, 'C-3': 1,
  'A-4': 4, 'B-4': 3, 'C-4': 2, 'D-4': 2,
  'D-2': 1, 'D-3': 2,
  'A-5': 4, 'A-6': 4,
  'B-5': 4, 'B-6': 4,
  'C-5': 4, 'C-6': 4,
};

const LOTES_SEED: LoteSpec[] = [
  { codigo: '26-001', estilo: 'lager', horasDesde: 22 },
  { codigo: '26-002', estilo: 'lager', horasDesde: 19.5 },
  { codigo: '26-003', estilo: 'ipa', horasDesde: 18.5 },
  { codigo: '26-004', estilo: 'ambar', horasDesde: 17.5 },
  { codigo: '26-005', estilo: 'lager', horasDesde: 14 },
  { codigo: '26-006', estilo: 'ambar', horasDesde: 13 },
  { codigo: '26-007', estilo: 'stout', horasDesde: 12 },
  { codigo: '26-008', estilo: 'lager', horasDesde: 11 },
  { codigo: '26-009', estilo: 'ambar', horasDesde: 67 },
  { codigo: '26-010', estilo: 'lager', horasDesde: 4 },
  { codigo: '26-011', estilo: 'stout', horasDesde: 62 },
  { codigo: '26-012', estilo: 'ambar', horasDesde: 15 },
  { codigo: '26-013', estilo: 'stout', horasDesde: 28 },
  { codigo: '26-014', estilo: 'lager', horasDesde: 2 },
  { codigo: '26-015', estilo: 'ipa', horasDesde: 5 },
  { codigo: '26-016', estilo: 'ipa', horasDesde: 13 },
  { codigo: '26-017', estilo: 'stout', horasDesde: 48 },
  { codigo: '26-018', estilo: 'ambar', horasDesde: 63 },
  { codigo: '26-019', estilo: 'ipa', horasDesde: 6 },
  { codigo: '26-020', estilo: 'lager', horasDesde: 3 },
  { codigo: '26-021', estilo: 'ipa', horasDesde: 10 },
  { codigo: '26-022', estilo: 'ambar', horasDesde: 44 },
  { codigo: '26-023', estilo: 'stout', horasDesde: 55 },
];

const PALLETS_SEED: PalletSeedSpec[] = [
  { lote: '26-001', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '4', nivel: 1, horasVencimiento: 90 * 24 },
  { lote: '26-002', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '5', nivel: 1, horasVencimiento: 90 * 24 },
  { lote: '26-003', envase: 'barrilSlim', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '5', nivel: 2, horasVencimiento: 60 * 24 },
  { lote: '26-004', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '5', nivel: 3, horasVencimiento: 120 * 24 },
  { lote: '26-005', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 1, horasVencimiento: 90 * 24 },
  { lote: '26-006', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 2, horasVencimiento: 120 * 24 },
  { lote: '26-007', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 3, horasVencimiento: 120 * 24 },
  { lote: '26-008', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 4, horasVencimiento: 90 * 24 },
  { lote: '26-009', envase: 'barrilEuro', cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '4', nivel: 2, horasVencimiento: 120 * 24 },
  { lote: '26-010', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMION, fila: 'B', columna: '4', nivel: 1, horasVencimiento: 90 * 24 },
  { lote: '26-011', envase: 'barrilEuro', cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '5', nivel: 1, horasVencimiento: 120 * 24 },
  { lote: '26-012', envase: 'barrilEuro', cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '6', nivel: 1, horasVencimiento: 120 * 24 },
  { lote: '26-013', envase: 'barrilEuro', cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '4', nivel: 1, horasVencimiento: 120 * 24 },
  { lote: '26-014', envase: 'barrilEuro', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '5', nivel: 1, horasVencimiento: 90 * 24 },
  { lote: '26-015', envase: 'barrilSlim', cantidad: 36, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '6', nivel: 1, horasVencimiento: 60 * 24 },
  { lote: '26-016', envase: 'cajaLatas', cantidad: 36, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '1', nivel: 1, horasVencimiento: 60 * 24 },
  { lote: '26-017', envase: 'cajaLatas', cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '2', nivel: 1, horasVencimiento: 120 * 24 },
  { lote: '26-018', envase: 'cajaLatas', cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '3', nivel: 1, horasVencimiento: 120 * 24 },
  { lote: '26-019', envase: 'cajaLatas', cantidad: 36, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '1', nivel: 1, horasVencimiento: 60 * 24 },
  { lote: '26-020', envase: 'cajaLatas', cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '2', nivel: 1, horasVencimiento: 90 * 24 },
  { lote: '26-021', envase: 'cajaLatas', cantidad: 36, estado: EstadoPallet.EN_CAMION, fila: 'B', columna: '3', nivel: 1, horasVencimiento: 60 * 24 },
  { lote: '26-022', envase: 'cajaLatas', cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '1', nivel: 1, horasVencimiento: 120 * 24 },
  { lote: '26-023', envase: 'cajaLatas', cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '2', nivel: 1, horasVencimiento: 120 * 24 },
];

const PARAMETROS_SISTEMA = [
  { clave: 'MAX_NIVELES_BARRIL', tipoDato: 'integer', valor: '4', descripcion: 'Máx. niveles de apilado para barriles' },
  { clave: 'MAX_NIVELES_LATA', tipoDato: 'integer', valor: '1', descripcion: 'Máx. niveles de apilado para latas (siempre 1)' },
  { clave: 'MAX_NIVELES_PETAINER', tipoDato: 'integer', valor: '5', descripcion: 'Petainer puede llegar hasta nivel 5 (exclusivo)' },
  { clave: 'CAPACIDAD_BODEGA_1_LATAS', tipoDato: 'integer', valor: '11', descripcion: 'Máx. pallets de latas en Bodega 1' },
  { clave: 'CAPACIDAD_BODEGA_2', tipoDato: 'integer', valor: '6', descripcion: 'Máx. pallets en Bodega 2' },
  { clave: 'UMBRAL_DERRAME_BODEGA_2', tipoDato: 'decimal', valor: '0.33', descripcion: 'Fracción de capacidad de latas que dispara alerta de derrame (1/3)' },
  { clave: 'ALERTA_CRITICA_HORAS', tipoDato: 'integer', valor: '6', descripcion: 'Horas restantes para alerta crítica FEFO' },
  { clave: 'ALERTA_PREVENTIVA_HORAS', tipoDato: 'integer', valor: '12', descripcion: 'Horas restantes para alerta preventiva FEFO' },
];

const horasAtras = (hours: number) => new Date(Date.now() - hours * 3600_000);
const diasFuturo = (days: number) => new Date(Date.now() + days * 86_400_000);

async function limpiarBaseDeDatos() {
  console.log('🗑️  Limpiando base de datos...');
  // Orden por FK — hijos primero
  await prisma.movimiento.deleteMany();
  await prisma.alerta.deleteMany();
  await prisma.notaCalidad.deleteMany();
  await prisma.stockBodega2.deleteMany();
  await prisma.palletPosicion.deleteMany();
  await prisma.pallet.deleteMany();
  await prisma.lote.deleteMany();
  await prisma.tipoCerveza.deleteMany();
  await prisma.tipoEnvase.deleteMany();
  await prisma.posicion.deleteMany();
  await prisma.bodega.deleteMany();
  await prisma.auditoria.deleteMany();
  await prisma.tipoUsuarioPermiso.deleteMany();
  await prisma.permiso.deleteMany();
  await prisma.usuario.deleteMany();
  await prisma.tipoUsuario.deleteMany();
  await prisma.parametro.deleteMany();
}

async function crearBodegas() {
  console.log('🏭 Creando bodegas...');
  const bodega1 = await prisma.bodega.create({
    data: { nombre: 'Bodega 1', tipo: TipoBodega.CAMARA_FRIO_1, capacidad: 47 },
  });
  const bodega2 = await prisma.bodega.create({
    data: { nombre: 'Bodega 2', tipo: TipoBodega.CAMARA_FRIO_2, capacidad: 6 },
  });
  const patio = await prisma.bodega.create({
    data: { nombre: 'El Patio', tipo: TipoBodega.PATIO, capacidad: 9999 },
  });
  console.log(`   Bodega 1: id=${bodega1.idBodega}, Bodega 2: id=${bodega2.idBodega}, Patio: id=${patio.idBodega}`);
  return { bodega1, bodega2, patio };
}

async function crearNivelesCelda(
  bodega: { idBodega: number },
  celda: { fila: string; columna: string; maxNivel: number },
  posiciones: Record<string, number>,
) {
  for (let nivel = 1; nivel <= celda.maxNivel; nivel++) {
    const pos = await prisma.posicion.create({
      data: {
        idBodega: bodega.idBodega,
        fila: celda.fila,
        columna: celda.columna,
        nivel,
        espacioFisico: `${celda.fila}${celda.columna}-N${nivel}`,
      },
    });
    posiciones[`${celda.fila}-${celda.columna}-${nivel}`] = pos.idPosicion;
  }
}

async function crearPosicionesCamara(bodega1: { idBodega: number }) {
  console.log('📍 Creando posiciones de Bodega 1...');
  const posiciones: Record<string, number> = {};
  for (const [key, maxNivel] of Object.entries(NIVELES_CAMARA)) {
    const [fila, columna] = key.split('-');
    await crearNivelesCelda(bodega1, { fila, columna, maxNivel }, posiciones);
  }
  console.log(`   ${Object.keys(posiciones).length} posiciones creadas`);
  console.log('📍 Bodega 2 configurada por cajas/lote (sin posiciones de pallet)');
  return posiciones;
}

async function crearRolesYUsuarios() {
  console.log('👥 Creando roles y usuarios...');
  // Los nombres deben coincidir con TIPO_A_ROL (auth.service.ts) e isPlantChief (user-state.service.ts).
  const rolJefe = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Jefe de planta' } });
  const rolReparto = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Personal de reparto' } });
  const rolCalidad = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Encargado de calidad' } });
  const rolAyudante = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Ayudante' } });

  const passYanet = await bcrypt.hash('123', 10);
  const passDummy = await bcrypt.hash('password123', 10);

  const calidad = await prisma.usuario.create({
    data: {
      rut: '15666777-8',
      nombre: 'Marcela',
      apellidoPaterno: 'Soto',
      correo: 'marcela@cuellonegro.cl',
      contrasena: passDummy,
      idTipoUsuario: rolCalidad.idTipoUsuario,
    },
  });

  await prisma.usuario.createMany({
    data: [
      {
        rut: '215352412',
        nombre: 'Yanet',
        apellidoPaterno: 'Cares',
        correo: 'yanet.cares@cuellonegro.cl',
        contrasena: passYanet,
        telefono: '912345678',
        idTipoUsuario: rolJefe.idTipoUsuario,
      },
      {
        rut: '16888999-0',
        nombre: 'Diego',
        apellidoPaterno: 'Rivas',
        correo: 'diego@cuellonegro.cl',
        contrasena: passDummy,
        idTipoUsuario: rolReparto.idTipoUsuario,
      },
      {
        rut: '17444555-9',
        nombre: 'Camila',
        apellidoPaterno: 'Muñoz',
        correo: 'camila@cuellonegro.cl',
        contrasena: passDummy,
        idTipoUsuario: rolAyudante.idTipoUsuario,
      },
    ],
  });

  return { calidad };
}

async function crearCatalogos(): Promise<CatalogosSeed> {
  console.log('🍺 Creando estilos y envases...');
  const lager = await prisma.tipoCerveza.create({ data: { nombreCerveza: 'Lager', vidaUtil: 90, horasMaxFueraACamara: 24 } });
  const ipa = await prisma.tipoCerveza.create({ data: { nombreCerveza: 'IPA', vidaUtil: 60, horasMaxFueraACamara: 24 } });
  const ambar = await prisma.tipoCerveza.create({ data: { nombreCerveza: 'Ambar', vidaUtil: 120, horasMaxFueraACamara: 72 } });
  const stout = await prisma.tipoCerveza.create({ data: { nombreCerveza: 'Stout', vidaUtil: 120, horasMaxFueraACamara: 72 } });
  const kombucha = await prisma.tipoCerveza.create({ data: { nombreCerveza: 'Kombucha', vidaUtil: 45, horasMaxFueraACamara: 12 } });

  const barrilEuro = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Barril Euro', cantidadMaxima: 16 } });
  const barrilSlim = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Barril Slim', cantidadMaxima: 14 } });
  const cajaLatas = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Caja Latas', cantidadMaxima: 72 } });
  const petainer = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Petainer', cantidadMaxima: 9 } });

  return {
    estilos: { lager, ipa, ambar, stout, kombucha },
    envases: { barrilEuro, barrilSlim, cajaLatas, petainer },
  };
}

async function crearLotes(estilos: CatalogosSeed['estilos']): Promise<Record<string, LoteCreado>> {
  console.log('📦 Creando lotes...');
  const lotes: Record<string, LoteCreado> = {};
  for (const spec of LOTES_SEED) {
    lotes[spec.codigo] = await prisma.lote.create({
      data: {
        idCerveza: estilos[spec.estilo].idCerveza,
        codigoLote: spec.codigo,
        fechaProducida: horasAtras(spec.horasDesde),
      },
    });
  }
  return lotes;
}

async function crearPalletsYPosiciones(ctx: {
  lotes: Record<string, LoteCreado>;
  envases: CatalogosSeed['envases'];
  posiciones: Record<string, number>;
}) {
  console.log('📐 Creando pallets y asignando posiciones...');
  for (const ps of PALLETS_SEED) {
    const key = `${ps.fila}-${ps.columna}-${ps.nivel}`;
    const posicionId = ctx.posiciones[key];
    if (!posicionId) {
      console.warn(`   ⚠️ Posición ${key} no encontrada, saltando pallet lote=${ps.lote}`);
      continue;
    }
    const lote = ctx.lotes[ps.lote];
    const pallet = await prisma.pallet.create({
      data: {
        idLote: lote.idLote,
        idEnvase: ctx.envases[ps.envase].idEnvase,
        cantidadProductos: ps.cantidad,
        fechaCreacion: lote.fechaProducida,
        fechaIngreso: new Date(),
        fechaVencimiento: diasFuturo(Math.floor(ps.horasVencimiento / 24)),
        estado: ps.estado,
      },
    });
    await prisma.palletPosicion.create({
      data: { idPallet: pallet.idPallet, idPosicion: posicionId, cantidad: ps.cantidad, fechaIngreso: new Date() },
    });
  }
  console.log(`   ${PALLETS_SEED.length} pallets creados y posicionados`);
}

async function crearStockBodega2YNota(ctx: {
  bodega2: { idBodega: number };
  lotes: Record<string, LoteCreado>;
  calidad: { idUsuario: number };
}) {
  console.log('🥫 Creando stock inicial de cajas de latas en Bodega 2...');
  await prisma.stockBodega2.createMany({
    data: [
      { idBodega: ctx.bodega2.idBodega, idLote: ctx.lotes['26-016'].idLote, cantidadCajas: 105, fechaActualizacion: new Date() },
      { idBodega: ctx.bodega2.idBodega, idLote: ctx.lotes['26-020'].idLote, cantidadCajas: 48, fechaActualizacion: new Date() },
    ],
  });
  console.log('📝 Creando nota de calidad de ejemplo...');
  const primerPallet = await prisma.pallet.findFirst({ where: { lote: { codigoLote: '26-001' } } });
  if (primerPallet) {
    await prisma.notaCalidad.create({
      data: {
        idPallet: primerPallet.idPallet,
        idUsuario: ctx.calidad.idUsuario,
        fecha: new Date(),
        contenido: 'Control temp. OK — 2.1°C al ingreso',
      },
    });
  }
}

async function crearParametros() {
  console.log('⚙️  Creando parámetros del sistema...');
  for (const param of PARAMETROS_SISTEMA) {
    await prisma.parametro.create({ data: { ...param, fechaActualizacion: new Date() } });
  }
}

async function main() {
  await limpiarBaseDeDatos();
  const { bodega1, bodega2 } = await crearBodegas();
  const posiciones = await crearPosicionesCamara(bodega1);
  const { calidad } = await crearRolesYUsuarios();
  const { estilos, envases } = await crearCatalogos();
  const lotes = await crearLotes(estilos);
  await crearPalletsYPosiciones({ lotes, envases, posiciones });
  await crearStockBodega2YNota({ bodega2, lotes, calidad });
  await crearParametros();

  console.log('\n✅ Seed finalizado exitosamente! 🚀');
  console.log('   Resumen:');
  console.log('   - 3 bodegas (Bodega 1, Bodega 2, Patio)');
  console.log(`   - ${Object.keys(posiciones).length} posiciones en Bodega 1 + stock de cajas en Bodega 2`);
  console.log('   - 4 roles, 4 usuarios');
  console.log('   - 5 estilos de cerveza, 4 tipos de envase');
  console.log(`   - ${LOTES_SEED.length} lotes, ${PALLETS_SEED.length} pallets posicionados`);
  console.log(`   - ${PARAMETROS_SISTEMA.length} parámetros del sistema`);
}

main()
  .catch((e) => {
    console.error('❌ Error en el seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
