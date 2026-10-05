import { PrismaClient, EstadoPallet, TipoBodega } from '@prisma/client';
import { fakerES as faker } from '@faker-js/faker';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Fecha de calendario (medianoche UTC) de hace N días, como la guarda el ingreso. */
const diasAtras = (days: number) => {
  const hoy = new Date();
  return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() - days));
};

async function main() {
  console.log('🗑️  Limpiando base de datos...');

  // Orden por FK — hijos primero
  await prisma.movimiento.deleteMany();
  await prisma.alerta.deleteMany();
  await prisma.notaCalidad.deleteMany();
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
    data: { nombre: 'Bodega 1', tipo: TipoBodega.CAMARA_FRIO_1, capacidad: 45 },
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

  // Zona Barriles: A-C × 4-6, 4 niveles
  const barrilNiveles: Record<string, number> = {
    'A-4': 4, 'A-5': 4, 'A-6': 4,
    'B-4': 3, 'B-5': 4, 'B-6': 4,
    'C-4': 2, 'C-5': 4, 'C-6': 4,
  };

  for (const [key, maxNivel] of Object.entries(barrilNiveles)) {
    const [fila, col] = key.split('-');
    for (let nivel = 1; nivel <= maxNivel; nivel++) {
      await crearPosicion(fila, col, nivel);
    }
  }

  // Zona Extra: D2 (1 nivel, solo latas), D3 (2 niveles)
  await crearPosicion('D', '2', 1);
  await crearPosicion('D', '3', 1);
  await crearPosicion('D', '3', 2);

  const totalPosiciones = Object.keys(posiciones).length;
  console.log(`   ${totalPosiciones} posiciones creadas`);

  // ── 3. Posiciones de Bodega 2 (lista simple, 6 pallets) ───────────────────

  console.log('📍 Creando posiciones de Bodega 2...');

  const posicionesBodega2: number[] = [];
  for (let i = 1; i <= 6; i++) {
    const pos = await prisma.posicion.create({
      data: {
        idBodega: bodega2.idBodega,
        fila: 'A',
        columna: i.toString(),
        nivel: 1,
        espacioFisico: `B2-${i}`,
      },
    });
    posicionesBodega2.push(pos.idPosicion);
  }

  // ── 4. Roles y Usuarios (Combinado con AUTH de Pancho) ─────────────────────

  console.log('👥 Creando roles y usuarios...');

  // Los nombres deben coincidir con TIPO_A_ROL (auth.service.ts) e isPlantChief (user-state.service.ts).
  const rolJefe = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Jefe de planta' } });
  const rolReparto = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Personal de reparto' } });
  const rolCalidad = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Calidad' } });
  const rolAyudante = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Ayudante' } });
  const rolEncargado = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Encargado' } });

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

  // Usuario de prueba para el rol ENCARGADO
  await prisma.usuario.create({
    data: {
      rut: '17444555-9',
      nombre: 'Camila',
      apellidoPaterno: 'Muñoz',
      correo: 'camila@cuellonegro.cl',
      contrasena: passDummy,
      idTipoUsuario: rolEncargado.idTipoUsuario,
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

  const barrilEuro = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Barril Euro' } });
  const barrilSlim = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Barril Slim' } });
  const cajaLatas = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Caja Latas' } });
  const petainer = await prisma.tipoEnvase.create({ data: { nombreEnvase: 'Petainer' } });

  // ── 6. Lotes ───────────────────────────────────────────────────────────────

  console.log('📦 Creando lotes...');

  // Edades en días para que la alerta Vencimiento muestre lotes críticos, preventivos y óptimos.
  const crearLote = async (cerveza: typeof lager, codigo: string, diasDesde: number) => {
    return prisma.lote.create({
      data: {
        idCerveza: cerveza.idCerveza,
        codigoLote: codigo,
        fechaProducida: diasAtras(diasDesde),
      },
    });
  };

  // Lotes para barriles
  const lote001 = await crearLote(lager, '26-001', 85);
  const lote002 = await crearLote(lager, '26-002', 80);
  const lote003 = await crearLote(ipa, '26-003', 56);
  const lote004 = await crearLote(ambar, '26-004', 30);
  const lote005 = await crearLote(lager, '26-005', 40);
  const lote006 = await crearLote(ambar, '26-006', 110);
  const lote007 = await crearLote(stout, '26-007', 20);
  const lote008 = await crearLote(lager, '26-008', 15);
  const lote009 = await crearLote(ambar, '26-009', 60);
  const lote010 = await crearLote(lager, '26-010', 4);
  const lote011 = await crearLote(stout, '26-011', 116);
  const lote012 = await crearLote(ambar, '26-012', 15);
  const lote013 = await crearLote(stout, '26-013', 28);
  const lote014 = await crearLote(lager, '26-014', 2);
  const lote015 = await crearLote(ipa, '26-015', 5);

  // Lotes para latas
  const lote016 = await crearLote(ipa, '26-016', 48);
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
    // ── Barriles (columnas 4-6 → Prisma columnas "4","5","6") ──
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

    const loteData = await prisma.lote.findUnique({ where: { idLote: ps.loteId }, include: { tipoCerveza: true } });
    const fechaProduccion = loteData?.fechaProducida ?? new Date();
    // Vencimiento = envasado + vida útil del estilo (RN-010).
    const fechaVencimiento = new Date(fechaProduccion);
    fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + (loteData?.tipoCerveza.vidaUtil ?? Math.floor(ps.horasVencimiento / 24)));

    const pallet = await prisma.pallet.create({
      data: {
        idLote: ps.loteId,
        idEnvase: ps.envaseId,
        cantidadProductos: ps.cantidad,
        fechaCreacion: fechaProduccion,
        fechaIngreso: new Date(),
        fechaVencimiento,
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

  // ── 7b. Pallets en el patio (DPO-005): esperan entrar a la cámara ──────────
  // La hora de llegada al patio inicia el plazo fuera de frío (RN-007): uno crítico,
  // uno preventivo y uno óptimo para la alerta Fuera de frío.

  console.log('🚚 Registrando pallets en el patio...');
  const posicionPatio = await prisma.posicion.create({
    data: { idBodega: patio.idBodega, fila: 'P', columna: '1', nivel: 1, espacioFisico: 'Patio' },
  });
  const palletsPatio = [
    { codigo: '26-024', cerveza: lager, envase: barrilEuro, cantidad: 16, horasEnPatio: 20 },
    { codigo: '26-025', cerveza: stout, envase: barrilSlim, cantidad: 15, horasEnPatio: 62 },
    { codigo: '26-026', cerveza: ipa, envase: cajaLatas, cantidad: 72, horasEnPatio: 2 },
  ];
  for (const pp of palletsPatio) {
    const lote = await crearLote(pp.cerveza, pp.codigo, 0);
    const llegada = new Date(Date.now() - pp.horasEnPatio * 3600_000);
    const fechaVencimiento = new Date(lote.fechaProducida);
    fechaVencimiento.setUTCDate(fechaVencimiento.getUTCDate() + pp.cerveza.vidaUtil);
    const pallet = await prisma.pallet.create({
      data: {
        idLote: lote.idLote, idEnvase: pp.envase.idEnvase, cantidadProductos: pp.cantidad,
        fechaCreacion: llegada, fechaIngreso: llegada, fechaVencimiento, estado: EstadoPallet.PATIO,
      },
    });
    await prisma.palletPosicion.create({
      data: { idPallet: pallet.idPallet, idPosicion: posicionPatio.idPosicion, cantidad: pp.cantidad, fechaIngreso: llegada },
    });
    await prisma.movimiento.create({
      data: { idUsuario: yanet.idUsuario, idPallet: pallet.idPallet, idPosicionDestino: posicionPatio.idPosicion, fechaMovimiento: llegada, cantidad: pp.cantidad },
    });
  }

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
    // Alerta Vencimiento (RN-008): días que faltan para vencer.
    { clave: 'ALERTA_VENCIMIENTO_CRITICO_DIAS', tipoDato: 'integer', valor: '7', descripcion: 'Días para vencer de la alerta crítica de vencimiento' },
    { clave: 'ALERTA_VENCIMIENTO_PREVENTIVO_DIAS', tipoDato: 'integer', valor: '14', descripcion: 'Días para vencer de la alerta preventiva de vencimiento' },
    // Cantidad máxima por pallet de cada envase (DPO-009).
    ...[[barrilEuro, 16], [barrilSlim, 15], [cajaLatas, 72], [petainer, 9]].map(([envase, maximo]) => ({
      clave: `CONFIG_ENVASE_MAX_${(envase as { idEnvase: number }).idEnvase}`, tipoDato: 'integer', valor: String(maximo),
      descripcion: `Cantidad máxima por pallet de ${(envase as { nombreEnvase: string }).nombreEnvase}`,
    })),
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
  console.log(`   - ${totalPosiciones} posiciones en Bodega 1 + 6 en Bodega 2`);
  console.log(`   - 5 roles, 4 usuarios`);
  console.log(`   - 5 estilos de cerveza, 4 tipos de envase`);
  console.log(`   - 26 lotes, ${palletsSeed.length} pallets en cámara y 3 en el patio`);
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
