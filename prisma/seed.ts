// prisma/seed.ts
// Carga los datos iniciales del mock del frontend en la base de datos MySQL.
// Ejecutar con: npx prisma db seed

import { PrismaClient, EstiloCerveza, EstadoPallet, TipoEnvase, TipoActividad } from '@prisma/client';

const prisma = new PrismaClient();

// ── Helpers ───────────────────────────────────────────────────────────────────
const h = (hours: number) => new Date(Date.now() - hours * 3600000);
const m = (mins: number)  => new Date(Date.now() - mins * 60000);

// Mapear strings del frontend a enums de Prisma
function mapEstilo(e: string): EstiloCerveza {
  const map: Record<string, EstiloCerveza> = {
    Lager: 'Lager', IPA: 'IPA', 'Ámbar': 'Ambar', Ambar: 'Ambar', Stout: 'Stout',
  };
  return map[e] ?? 'Lager';
}
function mapEstado(e: string): EstadoPallet {
  const map: Record<string, EstadoPallet> = {
    'En Cámara': 'EnCamara', 'En Camión': 'EnCamion', Despachado: 'Despachado',
    Entregado: 'Entregado', Reservado: 'Reservado',
  };
  return map[e] ?? 'EnCamara';
}

async function main() {
  console.log('🌱  Seeding database...');

  // Limpiar tablas en orden (para respetar FK)
  await prisma.notaCalidad.deleteMany();
  await prisma.pallet.deleteMany();
  await prisma.activityEntry.deleteMany();
  await prisma.config.deleteMany();
  await prisma.temperatura.deleteMany();

  // ─── Pallets ─────────────────────────────────────────────────────────────
  const pallets = [
    { id: 'seed-1',  lote: '26-001', estilo: 'Lager', envase: 'Barril', fechaEnvasado: h(22),   posicion: { row: 0, col: 3, nivel: 1 }, estado: 'En Cámara', cantidad: 48, notasCalidad: ['Control temp. OK — 2.1°C al ingreso'] },
    { id: 'seed-2',  lote: '26-002', estilo: 'Lager', envase: 'Barril', fechaEnvasado: h(19.5), posicion: { row: 0, col: 4, nivel: 1 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-2b', lote: '26-003', estilo: 'IPA',   envase: 'Barril', fechaEnvasado: h(18.5), posicion: { row: 0, col: 4, nivel: 2 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-2c', lote: '26-004', estilo: 'Ámbar', envase: 'Barril', fechaEnvasado: h(17.5), posicion: { row: 0, col: 4, nivel: 3 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-3',  lote: '26-005', estilo: 'Lager', envase: 'Barril', fechaEnvasado: h(14),   posicion: { row: 0, col: 5, nivel: 1 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-3b', lote: '26-006', estilo: 'Ámbar', envase: 'Barril', fechaEnvasado: h(13),   posicion: { row: 0, col: 5, nivel: 2 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-3c', lote: '26-007', estilo: 'Stout', envase: 'Barril', fechaEnvasado: h(12),   posicion: { row: 0, col: 5, nivel: 3 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-3d', lote: '26-008', estilo: 'Lager', envase: 'Barril', fechaEnvasado: h(11),   posicion: { row: 0, col: 5, nivel: 4 }, estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-5',  lote: '26-009', estilo: 'Ámbar', envase: 'Barril', fechaEnvasado: h(67),   posicion: { row: 0, col: 3 },           estado: 'En Cámara', cantidad: 40 },
    { id: 'seed-8',  lote: '26-010', estilo: 'Lager', envase: 'Barril', fechaEnvasado: h(4),    posicion: { row: 1, col: 3 },           estado: 'En Camión', cantidad: 48 },
    { id: 'seed-9',  lote: '26-011', estilo: 'Stout', envase: 'Barril', fechaEnvasado: h(62),   posicion: { row: 1, col: 4 },           estado: 'En Cámara', cantidad: 32 },
    { id: 'seed-11', lote: '26-012', estilo: 'Ámbar', envase: 'Barril', fechaEnvasado: h(15),   posicion: { row: 1, col: 5 },           estado: 'En Cámara', cantidad: 40 },
    { id: 'seed-13', lote: '26-013', estilo: 'Stout', envase: 'Barril', fechaEnvasado: h(28),   posicion: { row: 2, col: 3 },           estado: 'En Cámara', cantidad: 32 },
    { id: 'seed-16', lote: '26-014', estilo: 'Lager', envase: 'Barril', fechaEnvasado: h(2),    posicion: { row: 2, col: 4 },           estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-18', lote: '26-015', estilo: 'IPA',   envase: 'Barril', fechaEnvasado: h(5),    posicion: { row: 2, col: 5 },           estado: 'En Cámara', cantidad: 36 },
    { id: 'seed-4',  lote: '26-016', estilo: 'IPA',   envase: 'Lata',   fechaEnvasado: h(13),   posicion: { row: 0, col: 0, nivel: 1 }, estado: 'En Cámara', cantidad: 36 },
    { id: 'seed-6',  lote: '26-017', estilo: 'Stout', envase: 'Lata',   fechaEnvasado: h(48),   posicion: { row: 0, col: 1 },           estado: 'En Cámara', cantidad: 32 },
    { id: 'seed-7',  lote: '26-018', estilo: 'Ámbar', envase: 'Lata',   fechaEnvasado: h(63),   posicion: { row: 0, col: 2 },           estado: 'En Cámara', cantidad: 40 },
    { id: 'seed-10', lote: '26-019', estilo: 'IPA',   envase: 'Lata',   fechaEnvasado: h(6),    posicion: { row: 1, col: 0 },           estado: 'En Cámara', cantidad: 36 },
    { id: 'seed-12', lote: '26-020', estilo: 'Lager', envase: 'Lata',   fechaEnvasado: h(3),    posicion: { row: 1, col: 1 },           estado: 'En Cámara', cantidad: 48 },
    { id: 'seed-14', lote: '26-021', estilo: 'IPA',   envase: 'Lata',   fechaEnvasado: h(10),   posicion: { row: 1, col: 2 },           estado: 'En Camión', cantidad: 36 },
    { id: 'seed-15', lote: '26-022', estilo: 'Ámbar', envase: 'Lata',   fechaEnvasado: h(44),   posicion: { row: 2, col: 0 },           estado: 'En Cámara', cantidad: 40 },
    { id: 'seed-17', lote: '26-023', estilo: 'Stout', envase: 'Lata',   fechaEnvasado: h(55),   posicion: { row: 2, col: 1 },           estado: 'En Cámara', cantidad: 32 },
  ];

  for (const p of pallets) {
    await prisma.pallet.create({
      data: {
        id:            p.id,
        lote:          p.lote,
        estilo:        mapEstilo(p.estilo),
        envase:        p.envase as TipoEnvase,
        fechaEnvasado: p.fechaEnvasado,
        posicionRow:   p.posicion.row,
        posicionCol:   p.posicion.col,
        posicionNivel: p.posicion.nivel ?? 1,
        estado:        mapEstado(p.estado),
        cantidad:      p.cantidad,
        notasCalidad:  p.notasCalidad
          ? { create: p.notasCalidad.map((texto: string) => ({ texto })) }
          : undefined,
      },
    });
  }
  console.log(`✅  ${pallets.length} pallets creados`);

  // ─── Actividad ───────────────────────────────────────────────────────────
  const actividad = [
    { id: 'seed-a1', tipo: 'Ingreso',    lote: '26-014', estilo: 'Lager', fechaHora: m(120), descripcion: 'Ingreso desde línea de envasado. Posición D5 asignada por sistema FIFO.', usuario: 'Yanet C.',    cantidad: 48 },
    { id: 'seed-a2', tipo: 'Ingreso',    lote: '26-015', estilo: 'IPA',   fechaHora: m(300), descripcion: 'Ingreso de nuevo lote. Posición C6. Temperatura 2.0°C al ingreso.',      usuario: 'Jefe Planta', cantidad: 36 },
    { id: 'seed-a3', tipo: 'Despacho',   lote: '26-010', estilo: 'Lager', fechaHora: m(180), descripcion: 'Despacho a Camión Norte. 48 cajas. Pedido Distribuidora Sur.',             usuario: 'Yanet C.',    cantidad: 48 },
    { id: 'seed-a4', tipo: 'Nota',       lote: '26-017', estilo: 'Stout', fechaHora: m(240), descripcion: 'Control de temperatura: 2.1°C. Etiquetado correcto. Sin anomalías.',      usuario: 'Yanet C.' },
    { id: 'seed-a5', tipo: 'Movimiento', lote: '26-012', estilo: 'Ámbar', fechaHora: m(360), descripcion: 'Movido de posición C5 a B6 por reorganización FIFO. Sin daños.',          usuario: 'Jefe Planta' },
    { id: 'seed-a6', tipo: 'Ingreso',    lote: '26-023', estilo: 'Stout', fechaHora: m(420), descripcion: 'Ingreso desde línea 2. Posición C1. Lote con 32 cajas.',                  usuario: 'Jefe Planta', cantidad: 32 },
    { id: 'seed-a7', tipo: 'Despacho',   lote: '26-021', estilo: 'IPA',   fechaHora: m(480), descripcion: 'Despacho a Camión Este. 36 cajas. Pedido Cliente A (urgente FIFO).',      usuario: 'Yanet C.',    cantidad: 36 },
    { id: 'seed-a8', tipo: 'Ingreso',    lote: '26-009', estilo: 'Ámbar', fechaHora: m(660), descripcion: 'Ingreso lote Ámbar. Posición A4. Temperatura revisada OK.',               usuario: 'Yanet C.',    cantidad: 40 },
  ];

  for (const a of actividad) {
    await prisma.activityEntry.create({
      data: {
        id:          a.id,
        tipo:        a.tipo as TipoActividad,
        lote:        a.lote,
        estilo:      a.estilo,
        fechaHora:   a.fechaHora,
        descripcion: a.descripcion,
        usuario:     a.usuario,
        cantidad:    a.cantidad ?? null,
      },
    });
  }
  console.log(`✅  ${actividad.length} entradas de actividad creadas`);

  // ─── Config ──────────────────────────────────────────────────────────────
  await prisma.config.create({
    data: {
      tempMin:           1.0,
      tempMax:           4.0,
      tempAlerta:        5.0,
      alertasCritico:    6,
      alertasPreventivo: 12,
      limitesPorEstilo: { Lager: 24, IPA: 24, Ambar: 72, Stout: 72 },
    },
  });
  console.log('✅  Config creada');

  // ─── Temperatura ─────────────────────────────────────────────────────────
  await prisma.temperatura.create({ data: { valor: 2.1 } });
  console.log('✅  Temperatura inicial creada');

  console.log('\n🎉  Seed completado exitosamente!');
}

main()
  .catch((e) => {
    console.error('❌  Error en seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
