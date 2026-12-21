import { PrismaClient, EstadoPallet, TipoBodega } from '@prisma/client';
import { fakerES as faker } from '@faker-js/faker';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Genera una fecha ISO hace N horas desde ahora. */
const horasAtras = (hours: number) => new Date(Date.now() - hours * 3600_000);

/** Genera una fecha ISO en N días en el futuro. */
const diasFuturo = (days: number) => new Date(Date.now() + days * 86_400_000);

async function main() {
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

  // ── 1. Bodegas ─────────────────────────────────────────────────────────────

  console.log('🏭 Creando bodegas...');

  const bodega1 = await prisma.bodega.create({
    data: { nombre: 'Bodega 1', tipo: TipoBodega.CAMARA_FRIO_1, capacidad: 49 },
  });
  const bodega2 = await prisma.bodega.create({
    data: { nombre: 'Bodega 2', tipo: TipoBodega.CAMARA_FRIO_2, capacidad: 6 },
  });
  const patio = await prisma.bodega.create({
    data: { nombre: 'El Patio', tipo: TipoBodega.PATIO, capacidad: 9999 },
  });

  console.log(`   Bodega 1: id=${bodega1.idBodega}, Bodega 2: id=${bodega2.idBodega}, Patio: id=${patio.idBodega}`);

  // ── 2. Posiciones de Bodega 1 (un registro por nivel) ──────────────────────

  console.log('📍 Creando posiciones de Bodega 1...');

  const posiciones: Record<string, number> = {}; // "A-1-1" → idPosicion

  const crearPosicion = async (fila: string, columna: string, nivel: number) => {
    const pos = await prisma.posicion.create({
      data: {
        idBodega: bodega1.idBodega,
        fila,
        columna,
        nivel,
        espacioFisico: `${fila}${columna}-N${nivel}`,
      },
    });
    posiciones[`${fila}-${columna}-${nivel}`] = pos.idPosicion;
    return pos;
  };

  // Zona Latas: A-C × 1-3, 1 nivel
  for (const fila of ['A', 'B', 'C']) {
    for (let col = 1; col <= 3; col++) {
      await crearPosicion(fila, col.toString(), 1);
    }
  }

  // Zona Extra mixta: A-C en la antigua columna 4 y D4, con 4 niveles.
  const extraNiveles: Record<string, number> = {
    'A-4': 4, 'B-4': 3, 'C-4': 2, 'D-4': 4,
  };
  for (const [key, maxNivel] of Object.entries(extraNiveles)) {
    const [fila, col] = key.split('-');
    for (let nivel = 1; nivel <= maxNivel; nivel++) {
      await crearPosicion(fila, col, nivel);
    }
  }

  // Zona Extra original bajo latas: D2 solo para latas y D3 para ambos envases.
  await crearPosicion('D', '2', 1);
  await crearPosicion('D', '3', 1);
  await crearPosicion('D', '3', 2);

  // Zona Barriles: A-C × 5-6, 4 niveles
  const barrilNiveles: Record<string, number> = {
    'A-5': 4, 'A-6': 4,
    'B-5': 4, 'B-6': 4,
    'C-5': 4, 'C-6': 4,
  };

  for (const [key, maxNivel] of Object.entries(barrilNiveles)) {
    const [fila, col] = key.split('-');
    for (let nivel = 1; nivel <= maxNivel; nivel++) {
      await crearPosicion(fila, col, nivel);
    }
  }

  const totalPosiciones = Object.keys(posiciones).length;
  console.log(`   ${totalPosiciones} posiciones creadas`);

  // ── 3. Bodega 2 (almacena cajas de latas por lote, sin posiciones de pallet) ─
  console.log('📍 Bodega 2 configurada por cajas/lote (sin posiciones de pallet)');

  // ── 4. Roles y Usuarios (Combinado con AUTH de Pancho) ─────────────────────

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

  const yanet = await prisma.usuario.create({
    data: {
      rut: '215352412',
      nombre: 'Yanet',
      apellidoPaterno: 'Cares',
      correo: 'yanet.cares@cuellonegro.cl',
      contrasena: passYanet,
      telefono: '912345678',
      idTipoUsuario: rolJefe.idTipoUsuario,
    },
  });

  const reparto = await prisma.usuario.create({
    data: {
      rut: '16888999-0',
      nombre: 'Diego',
      apellidoPaterno: 'Rivas',
      correo: 'diego@cuellonegro.cl',
      contrasena: passDummy,
      idTipoUsuario: rolReparto.idTipoUsuario,
    },
  });

  // Usuario de prueba para el rol OPERARIO (Operario/Ayudante)
  await prisma.usuario.create({
    data: {
      rut: '17444555-9',
      nombre: 'Camila',
      apellidoPaterno: 'Muñoz',
      correo: 'camila@cuellonegro.cl',
      contrasena: passDummy,
      idTipoUsuario: rolAyudante.idTipoUsuario,
    },
  });

  // ── 5. Tipos de Cerveza y Envases ──────────────────────────────────────────

  console.log('🍺 Creando estilos y envases...');

  const lager = await prisma.tipoCerveza.create({
    data: { nombreCerveza: 'Lager', vidaUtil: 90, horasMaxFueraACamara: 24 },
  });
  const ipa = await prisma.tipoCerveza.create({
    data: { nombreCerveza: 'IPA', vidaUtil: 60, horasMaxFueraACamara: 24 },
  });
  const ambar = await prisma.tipoCerveza.create({
    data: { nombreCerveza: 'Ambar', vidaUtil: 120, horasMaxFueraACamara: 72 },
  });
  const stout = await prisma.tipoCerveza.create({
    data: { nombreCerveza: 'Stout', vidaUtil: 120, horasMaxFueraACamara: 72 },
  });
  const kombucha = await prisma.tipoCerveza.create({
    data: { nombreCerveza: 'Kombucha', vidaUtil: 45, horasMaxFueraACamara: 12 },
  });

  const barrilEuro = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Barril Euro', cantidadMaxima: 16 } });
  const barrilSlim = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Barril Slim', cantidadMaxima: 14 } });
  const cajaLatas = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Caja Latas', cantidadMaxima: 72 } });
  const petainer = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Petainer', cantidadMaxima: 9 } });

  // ── 6. Lotes ───────────────────────────────────────────────────────────────

  console.log('📦 Creando lotes...');

  const crearLote = async (cerveza: typeof lager, codigo: string, horasDesde: number) => {
    return prisma.lote.create({
      data: {
        idCerveza: cerveza.idCerveza,
        codigoLote: codigo,
        fechaProducida: horasAtras(horasDesde),
      },
    });
  };

  // Lotes para barriles
  const lote001 = await crearLote(lager, '26-001', 22);
  const lote002 = await crearLote(lager, '26-002', 19.5);
  const lote003 = await crearLote(ipa, '26-003', 18.5);
  const lote004 = await crearLote(ambar, '26-004', 17.5);
  const lote005 = await crearLote(lager, '26-005', 14);
  const lote006 = await crearLote(ambar, '26-006', 13);
  const lote007 = await crearLote(stout, '26-007', 12);
  const lote008 = await crearLote(lager, '26-008', 11);
  const lote009 = await crearLote(ambar, '26-009', 67);
  const lote010 = await crearLote(lager, '26-010', 4);
  const lote011 = await crearLote(stout, '26-011', 62);
  const lote012 = await crearLote(ambar, '26-012', 15);
  const lote013 = await crearLote(stout, '26-013', 28);
  const lote014 = await crearLote(lager, '26-014', 2);
  const lote015 = await crearLote(ipa, '26-015', 5);

  // Lotes para latas
  const lote016 = await crearLote(ipa, '26-016', 13);
  const lote017 = await crearLote(stout, '26-017', 48);
  const lote018 = await crearLote(ambar, '26-018', 63);
  const lote019 = await crearLote(ipa, '26-019', 6);
  const lote020 = await crearLote(lager, '26-020', 3);
  const lote021 = await crearLote(ipa, '26-021', 10);
  const lote022 = await crearLote(ambar, '26-022', 44);
  const lote023 = await crearLote(stout, '26-023', 55);

  // ── 7. Pallets + Posiciones (alineados al mock-data del frontend) ──────────

  console.log('📐 Creando pallets y asignando posiciones...');

  interface PalletSeedData {
    loteId: number;
    envaseId: number;
    cantidad: number;
    estado: EstadoPallet;
    fila: string;
    columna: string;
    nivel: number;
    horasVencimiento: number; // horas hasta vencimiento
  }

  const palletsSeed: PalletSeedData[] = [
    // ── Zona Extra (incluye posiciones que antes iniciaban la zona de barriles) ──
    { loteId: lote001.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '4', nivel: 1, horasVencimiento: 90 * 24 },
    { loteId: lote002.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '5', nivel: 1, horasVencimiento: 90 * 24 },
    { loteId: lote003.idLote, envaseId: barrilSlim.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '5', nivel: 2, horasVencimiento: 60 * 24 },
    { loteId: lote004.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '5', nivel: 3, horasVencimiento: 120 * 24 },
    { loteId: lote005.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 1, horasVencimiento: 90 * 24 },
    { loteId: lote006.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 2, horasVencimiento: 120 * 24 },
    { loteId: lote007.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 3, horasVencimiento: 120 * 24 },
    { loteId: lote008.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '6', nivel: 4, horasVencimiento: 90 * 24 },
    { loteId: lote009.idLote, envaseId: barrilEuro.idEnvase, cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '4', nivel: 2, horasVencimiento: 120 * 24 },
    { loteId: lote010.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMION, fila: 'B', columna: '4', nivel: 1, horasVencimiento: 90 * 24 },
    { loteId: lote011.idLote, envaseId: barrilEuro.idEnvase, cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '5', nivel: 1, horasVencimiento: 120 * 24 },
    { loteId: lote012.idLote, envaseId: barrilEuro.idEnvase, cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '6', nivel: 1, horasVencimiento: 120 * 24 },
    { loteId: lote013.idLote, envaseId: barrilEuro.idEnvase, cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '4', nivel: 1, horasVencimiento: 120 * 24 },
    { loteId: lote014.idLote, envaseId: barrilEuro.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '5', nivel: 1, horasVencimiento: 90 * 24 },
    { loteId: lote015.idLote, envaseId: barrilSlim.idEnvase, cantidad: 36, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '6', nivel: 1, horasVencimiento: 60 * 24 },

    // ── Latas (columnas 1-3 → Prisma columnas "1","2","3") ──
    { loteId: lote016.idLote, envaseId: cajaLatas.idEnvase, cantidad: 36, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '1', nivel: 1, horasVencimiento: 60 * 24 },
    { loteId: lote017.idLote, envaseId: cajaLatas.idEnvase, cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '2', nivel: 1, horasVencimiento: 120 * 24 },
    { loteId: lote018.idLote, envaseId: cajaLatas.idEnvase, cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'A', columna: '3', nivel: 1, horasVencimiento: 120 * 24 },
    { loteId: lote019.idLote, envaseId: cajaLatas.idEnvase, cantidad: 36, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '1', nivel: 1, horasVencimiento: 60 * 24 },
    { loteId: lote020.idLote, envaseId: cajaLatas.idEnvase, cantidad: 48, estado: EstadoPallet.EN_CAMARA, fila: 'B', columna: '2', nivel: 1, horasVencimiento: 90 * 24 },
    { loteId: lote021.idLote, envaseId: cajaLatas.idEnvase, cantidad: 36, estado: EstadoPallet.EN_CAMION, fila: 'B', columna: '3', nivel: 1, horasVencimiento: 60 * 24 },
    { loteId: lote022.idLote, envaseId: cajaLatas.idEnvase, cantidad: 40, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '1', nivel: 1, horasVencimiento: 120 * 24 },
    { loteId: lote023.idLote, envaseId: cajaLatas.idEnvase, cantidad: 32, estado: EstadoPallet.EN_CAMARA, fila: 'C', columna: '2', nivel: 1, horasVencimiento: 120 * 24 },
  ];

  for (const ps of palletsSeed) {
    const posKey = `${ps.fila}-${ps.columna}-${ps.nivel}`;
    const posicionId = posiciones[posKey];

    if (!posicionId) {
      console.warn(`   ⚠️ Posición ${posKey} no encontrada, saltando pallet lote=${ps.loteId}`);
      continue;
    }

    const loteData = await prisma.lote.findUnique({ where: { idLote: ps.loteId } });
    const fechaProduccion = loteData?.fechaProducida ?? new Date();

    const pallet = await prisma.pallet.create({
      data: {
        idLote: ps.loteId,
        idEnvase: ps.envaseId,
        cantidadProductos: ps.cantidad,
        fechaCreacion: fechaProduccion,
        fechaIngreso: new Date(),
        fechaVencimiento: diasFuturo(Math.floor(ps.horasVencimiento / 24)),
        estado: ps.estado,
      },
    });

    // Asignar posición
    await prisma.palletPosicion.create({
      data: {
        idPallet: pallet.idPallet,
        idPosicion: posicionId,
        cantidad: ps.cantidad,
        fechaIngreso: new Date(),
      },
    });
  }

  console.log(`   ${palletsSeed.length} pallets creados y posicionados`);

  // ── 7b. Stock inicial de ejemplo en Bodega 2 (cajas de latas por lote) ────
  console.log('🥫 Creando stock inicial de cajas de latas en Bodega 2...');
  await prisma.stockBodega2.createMany({
    data: [
      { idBodega: bodega2.idBodega, idLote: lote016.idLote, cantidadCajas: 105, fechaActualizacion: new Date() },
      { idBodega: bodega2.idBodega, idLote: lote020.idLote, cantidadCajas: 48, fechaActualizacion: new Date() },
    ],
  });

  // ── 8. Nota de calidad de ejemplo ──────────────────────────────────────────

  console.log('📝 Creando nota de calidad de ejemplo...');

  // Buscar el primer pallet creado (lote 26-001)
  const primerPallet = await prisma.pallet.findFirst({
    where: { lote: { codigoLote: '26-001' } },
  });

  if (primerPallet) {
    await prisma.notaCalidad.create({
      data: {
        idPallet: primerPallet.idPallet,
        idUsuario: calidad.idUsuario,
        fecha: new Date(),
        contenido: 'Control temp. OK — 2.1°C al ingreso',
      },
    });
  }

  // ── 9. Parámetros del sistema ──────────────────────────────────────────────

  console.log('⚙️  Creando parámetros del sistema...');

  const parametros = [
    { clave: 'MAX_NIVELES_BARRIL', tipoDato: 'integer', valor: '4', descripcion: 'Máx. niveles de apilado para barriles' },
    { clave: 'MAX_NIVELES_LATA', tipoDato: 'integer', valor: '1', descripcion: 'Máx. niveles de apilado para latas (siempre 1)' },
    { clave: 'MAX_NIVELES_PETAINER', tipoDato: 'integer', valor: '5', descripcion: 'Petainer puede llegar hasta nivel 5 (exclusivo)' },
    { clave: 'CAPACIDAD_BODEGA_1_LATAS', tipoDato: 'integer', valor: '11', descripcion: 'Máx. pallets de latas en Bodega 1' },
    { clave: 'CAPACIDAD_BODEGA_2', tipoDato: 'integer', valor: '6', descripcion: 'Máx. pallets en Bodega 2' },
    { clave: 'UMBRAL_DERRAME_BODEGA_2', tipoDato: 'decimal', valor: '0.33', descripcion: 'Fracción de capacidad de latas que dispara alerta de derrame (1/3)' },
    { clave: 'ALERTA_CRITICA_HORAS', tipoDato: 'integer', valor: '6', descripcion: 'Horas restantes para alerta crítica FEFO' },
    { clave: 'ALERTA_PREVENTIVA_HORAS', tipoDato: 'integer', valor: '12', descripcion: 'Horas restantes para alerta preventiva FEFO' },
  ];

  for (const p of parametros) {
    await prisma.parametro.create({
      data: {
        ...p,
        fechaActualizacion: new Date(),
      },
    });
  }

  // ── Resumen ────────────────────────────────────────────────────────────────

  console.log('\n✅ Seed finalizado exitosamente! 🚀');
  console.log('   Resumen:');
  console.log(`   - 3 bodegas (Bodega 1, Bodega 2, Patio)`);
  console.log(`   - ${totalPosiciones} posiciones en Bodega 1 + stock de cajas en Bodega 2`);
  console.log(`   - 5 roles, 4 usuarios`);
  console.log(`   - 5 estilos de cerveza, 4 tipos de envase`);
  console.log(`   - 23 lotes, ${palletsSeed.length} pallets posicionados`);
  console.log(`   - ${parametros.length} parámetros del sistema`);
}

main()
  .catch((e) => {
    console.error('❌ Error en el seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
