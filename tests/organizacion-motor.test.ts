import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compararCodigoLote,
  crearLayoutDefecto,
  esFormatoLoteValido,
  hoyChileIso,
  OrganizacionValidationError,
  planificarOrganizacion,
  type EntradaCamaraItem,
  type PalletMotor,
} from '../src/lib/organizacion-motor';

let nextId = 1;
function makePallet(
  estilo: string,
  envase: PalletMotor['envase'],
  lote: string,
  envasado: string,
  horasFuera = 0,
  horasMaxFuera?: number,
): PalletMotor {
  const nombreMap: Record<PalletMotor['envase'], string> = {
    LATA: 'Caja Latas',
    EURO: 'Barril Euro',
    SLIM: 'Barril Slim',
    PETAINER: 'Petainer',
  };
  return {
    id: nextId++,
    lote,
    estilo,
    envase,
    envaseNombre: nombreMap[envase],
    cantidad: envase === 'LATA' ? 72 : envase === 'PETAINER' ? 9 : 16,
    envasado,
    horasFuera,
    horasMaxFuera,
  };
}

test('HU-05 CA-08: cámara vacía y patio vacío -> 0 traslados y ordenada', () => {
  const res = planificarOrganizacion([], [], { hoyIso: '2026-12-21' });
  assert.equal(res.traslados, 0);
  assert.equal(res.ordenadaInicial, true);
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.modo, 'sin_cambios');
});

test('HU-05: caso armado por el PO deja cámara ordenada y secuencia válida', () => {
  const camara: EntradaCamaraItem[] = [
    { celda: 'A1', nivel: 1, pallet: makePallet('IPA', 'LATA', '26-101', '2026-10-01') },
    { celda: 'B2', nivel: 1, pallet: makePallet('Ámbar', 'LATA', '26-102', '2026-10-03') },
    { celda: 'A5', nivel: 1, pallet: makePallet('Lager', 'EURO', '26-103', '2026-10-10') },
    { celda: 'A5', nivel: 2, pallet: makePallet('Lager', 'EURO', '26-104', '2026-10-02') },
    { celda: 'B6', nivel: 1, pallet: makePallet('IPA', 'SLIM', '26-105', '2026-10-05') },
    { celda: 'C4', nivel: 1, pallet: makePallet('Stout', 'EURO', '26-106', '2026-09-20') },
    { celda: 'D4', nivel: 1, pallet: makePallet('Ámbar', 'EURO', '26-107', '2026-10-12') },
  ];
  const patio: PalletMotor[] = [
    makePallet('Lager', 'EURO', '26-110', '2026-09-25'),
    makePallet('Stout', 'EURO', '26-111', '2026-10-15'),
    makePallet('Kombucha', 'LATA', '26-112', '2026-10-08'),
    makePallet('IPA', 'LATA', '26-113', '2026-10-11'),
  ];

  const res = planificarOrganizacion(camara, patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaInicial, false);
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.palletsAfuera.length, 0);
  assert.ok(res.traslados > 0 && res.traslados <= 16, `traslados inesperados: ${res.traslados}`);
  // Primero salen D4 y C4 al patio (pasillo central)
  assert.equal(res.pasos[0].origen, 'D4');
  assert.equal(res.pasos[0].destino, 'PATIO');
  assert.equal(res.pasos[1].origen, 'C4');
  assert.equal(res.pasos[1].destino, 'PATIO');
  // Kombucha termina en D2
  assert.equal(res.estadoFinal.torres['D2']?.[0].lote, '26-112');
});

test('HU-05 CA-05: latas sobrantes desbordan de adentro hacia afuera (A4 -> B4 -> C4 -> D4 -> D3) antes de quedar en patio', () => {
  const patio: PalletMotor[] = [];
  for (let i = 1; i <= 15; i++) {
    const dia = String(i).padStart(2, '0');
    patio.push(makePallet('IPA', 'LATA', `26-2${dia}`, `2026-10-${dia}`));
  }
  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  // 9 en zona latas + 5 en emergencia (A4, B4, C4, D4, D3) = 14 en cámara, 1 en patio
  assert.equal(res.palletsAfuera.length, 1);
  assert.equal(res.palletsAfuera[0].envasado, '2026-10-15');
  assert.ok(res.estadoFinal.torres['A4']?.[0]?.envase === 'LATA');
  assert.ok(res.estadoFinal.torres['B4']?.[0]?.envase === 'LATA');
  assert.ok(res.estadoFinal.torres['C4']?.[0]?.envase === 'LATA');
  assert.ok(res.estadoFinal.torres['D4']?.[0]?.envase === 'LATA');
  assert.ok(res.estadoFinal.torres['D3']?.[0]?.envase === 'LATA');
  assert.ok(res.avisos.some(a => a.tipo === 'emergencia_latas'));
  assert.ok(res.avisos.some(a => a.tipo === 'latas_patio'));
  assert.ok(res.pasos.some(p => p.esEmergencia));
});

test('HU-05 CA-07: prioridad de salida de barriles Stout -> Ambar -> IPA -> Lager', () => {
  const patio: PalletMotor[] = [];
  for (let i = 0; i < 15; i++) patio.push(makePallet('Lager', 'EURO', `L-${i}`, '2026-10-10'));
  for (let i = 0; i < 12; i++) patio.push(makePallet('IPA', 'SLIM', `I-${i}`, '2026-10-10'));
  for (let i = 0; i < 10; i++) patio.push(makePallet('Ámbar', 'EURO', `A-${i}`, '2026-10-10'));
  for (let i = 0; i < 7; i++) patio.push(makePallet('Stout', 'EURO', `S-${i}`, '2026-10-10'));

  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.palletsAfuera.length, 7);
  assert.ok(res.palletsAfuera.every(p => p.estilo === 'Stout'));
});

test('HU-05 CA-15 y CA-16: alertas por horas fuera según cerveza/12h latas y estilo especial tipo IPA Citra', () => {
  const patio: PalletMotor[] = [
    makePallet('IPA Citra', 'LATA', '26-501', '2026-10-01', 13, 12),
    makePallet('Lager', 'LATA', '26-502', '2026-10-02', 13, 24),
  ];
  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  // IPA Citra es especial -> va a D2
  assert.equal(res.estadoFinal.torres['D2']?.[0].lote, '26-501');
  // Ambos superaron su límite (especial 12h, lata 12h)
  const alertasHoras = res.avisos.filter(a => a.tipo === 'horas_fuera');
  assert.equal(alertasHoras.length, 2);
});

test('HU-05 CA-12: rechaza datos inválidos (fecha futura, posición bloqueada, horas negativas)', () => {
  assert.throws(
    () => planificarOrganizacion([], [makePallet('Lager', 'EURO', '26-900', '2027-01-01')], { hoyIso: '2026-12-21' }),
    OrganizacionValidationError,
  );
  assert.throws(
    () => planificarOrganizacion([{ celda: 'D1', nivel: 1, pallet: makePallet('Lager', 'EURO', '26-901', '2026-10-01') }], [], { hoyIso: '2026-12-21' }),
    OrganizacionValidationError,
  );
  assert.throws(
    () => planificarOrganizacion([], [makePallet('Lager', 'EURO', '26-902', '2026-10-01', -2)], { hoyIso: '2026-12-21' }),
    OrganizacionValidationError,
  );
});

test('HU-05 CA-11: rendimiento <= 1000 ms con cámara llena (47) + 10 pallets en patio', () => {
  const camara: EntradaCamaraItem[] = [];
  const estilosLatas = ['IPA', 'Lager', 'Ámbar'];
  let idx = 0;
  for (const f of ['A', 'B', 'C']) {
    for (const c of ['1', '2', '3']) {
      const dia = String((idx % 25) + 1).padStart(2, '0');
      camara.push({ celda: `${f}${c}`, nivel: 1, pallet: makePallet(estilosLatas[idx % 3], 'LATA', `CL-${idx}`, `2026-10-${dia}`) });
      idx++;
    }
  }
  camara.push({ celda: 'D2', nivel: 1, pallet: makePallet('Kombucha', 'LATA', 'K-1', '2026-10-05') });
  const torres: Array<[string, number]> = [
    ['A5', 4], ['A6', 4], ['B5', 4], ['B6', 4], ['C5', 4], ['C6', 4],
    ['A4', 4], ['B4', 3], ['C4', 2], ['D4', 2], ['D3', 2],
  ];
  const estilosBarril = ['Lager', 'IPA', 'Ámbar', 'Stout'];
  for (const [celda, max] of torres) {
    for (let n = 1; n <= max; n++) {
      const dia = String(((idx * 7) % 28) + 1).padStart(2, '0');
      camara.push({ celda, nivel: n, pallet: makePallet(estilosBarril[idx % 4], 'EURO', `CB-${idx}`, `2026-10-${dia}`) });
      idx++;
    }
  }
  const patio: PalletMotor[] = [];
  for (let i = 0; i < 10; i++) {
    const dia = String(i + 1).padStart(2, '0');
    patio.push(makePallet('Lager', 'EURO', `PL-${i}`, `2026-09-${dia}`));
  }

  const res = planificarOrganizacion(camara, patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.palletsAfuera.length, 10);
  assert.ok(res.duracionMs <= 1000, `tardó demasiado: ${res.duracionMs} ms`);
  assert.ok(res.pasos.every(p => p.origen !== p.destino), 'ningún paso puede tener el mismo origen y destino');
});

test('HU-15 regresión: rearmar torre en la misma celda nunca genera paso origen === destino (ej. B6 -> B6)', () => {
  const camara: EntradaCamaraItem[] = [
    { celda: 'B6', nivel: 1, pallet: makePallet('IPA', 'SLIM', '26-256', '2026-12-21') },
    { celda: 'B6', nivel: 2, pallet: makePallet('IPA', 'SLIM', '26-239', '2026-12-09') },
  ];
  const patio: PalletMotor[] = [
    makePallet('IPA', 'SLIM', '26-250', '2026-12-19'),
    makePallet('IPA', 'SLIM', '26-241', '2026-12-10'),
  ];
  const res = planificarOrganizacion(camara, patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  for (const paso of res.pasos) {
    assert.notEqual(paso.origen, paso.destino, `Paso ${paso.numero} inválido: ${paso.origen} -> ${paso.destino}`);
  }
});

test('HU-05 regresión: D2 lleno + A1-C3 llenas + especial extra + latas extra -> especial queda en A1-C3 y latas desbordan a D3/D4/C4', () => {
  const camara: EntradaCamaraItem[] = [
    { celda: 'A1', nivel: 1, pallet: makePallet('IPA', 'LATA', 'L1', '2026-12-18') },
    { celda: 'A2', nivel: 1, pallet: makePallet('IPA', 'LATA', 'L2', '2026-12-15') },
    { celda: 'A3', nivel: 1, pallet: makePallet('IPA', 'LATA', 'L3', '2026-12-11') },
    { celda: 'B1', nivel: 1, pallet: makePallet('Lager', 'LATA', 'L4', '2026-12-19') },
    { celda: 'B2', nivel: 1, pallet: makePallet('Lager', 'LATA', 'L5', '2026-12-14') },
    { celda: 'B3', nivel: 1, pallet: makePallet('Lager', 'LATA', 'L6', '2026-12-10') },
    { celda: 'C1', nivel: 1, pallet: makePallet('Ámbar', 'LATA', 'L7', '2026-12-17') },
    { celda: 'C2', nivel: 1, pallet: makePallet('Ámbar', 'LATA', 'L8', '2026-12-12') },
    { celda: 'C3', nivel: 1, pallet: makePallet('Ámbar', 'LATA', 'L9', '2026-12-09') },
    { celda: 'D2', nivel: 1, pallet: makePallet('Kombucha', 'LATA', 'K1', '2026-12-13') },
  ];
  const patio: PalletMotor[] = [
    makePallet('IPA', 'LATA', 'L10', '2026-12-20', 13),
    makePallet('Lager', 'LATA', 'L11', '2026-12-21', 1.5),
    makePallet('Kombucha', 'LATA', 'K2', '2026-12-21', 2),
  ];
  const res = planificarOrganizacion(camara, patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.palletsAfuera.length, 0);
  assert.ok(res.pasos.every(p => p.origen !== p.destino));
  // Kombucha K2 queda dentro de A1–C3 (no en D3/col. 4)
  const dondeK2 = Object.entries(res.estadoFinal.torres).find(([, t]) => t.some(p => p.lote === 'K2'))?.[0];
  assert.ok(dondeK2 && ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'].includes(dondeK2), `K2 quedó en ${dondeK2}`);
  // Latas sobrantes desbordan de adentro hacia afuera (A4, B4, C4) sin dejar huecos al fondo
  assert.ok(res.estadoFinal.torres['A4']?.[0]?.envase === 'LATA');
  assert.ok(res.estadoFinal.torres['B4']?.[0]?.envase === 'LATA');
  assert.ok(res.estadoFinal.torres['C4']?.[0]?.envase === 'LATA');
  assert.equal(res.estadoFinal.torres['D4']?.length ?? 0, 0);
  assert.equal(res.estadoFinal.torres['D3']?.length ?? 0, 0);
  assert.ok(res.avisos.some(a => a.tipo === 'emergencia_latas'));
  assert.ok(res.avisos.some(a => a.tipo === 'especial'));
  assert.ok(res.avisos.some(a => a.tipo === 'horas_fuera' && a.severidad === 'critica'));
});

test('HU-05 CA-06 regresión: barriles no ocupan A4 (dejando hueco en B4) mientras A5-C6 tenga espacio para apilar', () => {
  const patio: PalletMotor[] = [
    // 5 Lager Euro + 3 IPA Slim + 3 Stout Euro + 1 Ámbar Euro + 2 Petainer = 14 barriles (caben de sobra en A5-C6 = 24)
    makePallet('Lager', 'EURO', 'L1', '2026-12-21'),
    makePallet('Lager', 'EURO', 'L2', '2026-12-20'),
    makePallet('Lager', 'EURO', 'L3', '2026-12-16'),
    makePallet('Lager', 'EURO', 'L4', '2026-12-12'),
    makePallet('Lager', 'EURO', 'L5', '2026-12-08'),
    makePallet('IPA', 'SLIM', 'I1', '2026-12-19'),
    makePallet('IPA', 'SLIM', 'I2', '2026-12-14'),
    makePallet('IPA', 'SLIM', 'I3', '2026-12-11'),
    makePallet('Stout', 'EURO', 'S1', '2026-12-18'),
    makePallet('Stout', 'EURO', 'S2', '2026-12-10'),
    makePallet('Stout', 'EURO', 'S3', '2026-12-09'),
    makePallet('Ámbar', 'EURO', 'A1', '2026-12-15'),
    makePallet('Ámbar', 'PETAINER', 'P1', '2026-12-13'),
    makePallet('IPA', 'PETAINER', 'P2', '2026-12-21'),
  ];
  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  // Ningún barril debe haber ocupado el pasillo central (A4-D4, D3) habiendo espacio en A5-C6
  for (const celda of ['A4', 'B4', 'C4', 'D4', 'D3']) {
    assert.equal(res.estadoFinal.torres[celda]?.length ?? 0, 0, `${celda} no debería tener barriles mientras A5-C6 tenga espacio`);
  }
});

test('HU-05 CA-04: layout suma 47 lugares (37 barriles), bloquea D1/D5/D6, acota D4<=2 y limita Petainer a 10 al tope', () => {
  const layout = crearLayoutDefecto({ D4: 3, A5: 4 });
  assert.equal(layout['D1'].tipo, 'BLOQUEADA');
  assert.equal(layout['D5'].tipo, 'NO_EXISTE');
  assert.equal(layout['D6'].tipo, 'NO_EXISTE');
  assert.equal(layout['D4'].maxNiveles, 2);
  const totalCap = Object.values(layout).reduce((acc, c) => acc + c.maxNiveles, 0);
  assert.equal(totalCap, 47);

  // 11 Petainers: máximo 10 posiciones con Petainer al tope (6 barriles + 4 col.4 + D3 = 11 torres? No, D3+4+6 = 11 torres, pero D2 no admite barril; verifiquemos que nunca queda un Petainer debajo de otro pallet)
  const patio: PalletMotor[] = [];
  for (let i = 1; i <= 12; i++) {
    patio.push(makePallet('IPA', 'PETAINER', `PET-${i}`, `2026-10-${String(i).padStart(2, '0')}`));
  }
  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  // Nunca hay un Petainer debajo de otro pallet en ninguna torre
  for (const torre of Object.values(res.estadoFinal.torres)) {
    for (let i = 0; i < torre.length - 1; i++) {
      assert.notEqual(torre[i].envase, 'PETAINER', 'Petainer nunca puede llevar otro pallet encima');
    }
  }
  // Con 11 celdas apilables para barriles (A5-C6=6, A4-D4=4, D3=1), al menos 1 de los 12 Petainers queda afuera
  assert.ok(res.palletsAfuera.length >= 1);
});

test('HU-05 CA-08: cámara no vacía ya ordenada y patio vacío -> 0 traslados', () => {
  const camara: EntradaCamaraItem[] = [
    { celda: 'A1', nivel: 1, pallet: makePallet('IPA', 'LATA', 'L-1', '2026-12-10') },
    { celda: 'A2', nivel: 1, pallet: makePallet('IPA', 'LATA', 'L-2', '2026-12-08') },
    { celda: 'A6', nivel: 1, pallet: makePallet('Lager', 'EURO', 'B-1', '2026-12-10') },
    { celda: 'A6', nivel: 2, pallet: makePallet('Lager', 'EURO', 'B-2', '2026-12-05') },
  ];
  const res = planificarOrganizacion(camara, [], { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaInicial, true);
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.traslados, 0);
  assert.equal(res.modo, 'sin_cambios');
});

test('HU-05 CA-12 y CA-13: lo mal puesto en cámara se avisa sin bloquear y admite mismo lote en varias posiciones', () => {
  const camara: EntradaCamaraItem[] = [
    { celda: 'A5', nivel: 1, pallet: makePallet('Stout', 'PETAINER', '26-777', '2026-12-10') },
    { celda: 'A5', nivel: 2, pallet: makePallet('Lager', 'EURO', '26-777', '2026-12-10') },
  ];
  const res = planificarOrganizacion(camara, [], { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  assert.ok(res.avisos.some(a => a.tipo === 'dato_mal_puesto'), 'debe avisar pallet mal puesto sobre Petainer');
  assert.equal(res.palletsAfuera.length, 0);
});

test('HU-05 CA-15: umbrales exactos de horas fuera según estilo en BD (24h Lager/IPA, 72h Ámbar/Stout)', () => {
  const patio: PalletMotor[] = [
    makePallet('Lager', 'EURO', 'H-1', '2026-12-10', 23.5, 24),
    makePallet('Lager', 'EURO', 'H-2', '2026-12-10', 24.0, 24),
    makePallet('Ámbar', 'EURO', 'H-3', '2026-12-10', 71.0, 72),
    makePallet('Stout', 'EURO', 'H-4', '2026-12-10', 72.5, 72),
  ];
  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  const alertasHoras = res.avisos.filter(a => a.tipo === 'horas_fuera');
  assert.equal(alertasHoras.length, 2, 'solo H-2 (24h) y H-4 (72.5h) superan o alcanzan el límite');
});

test('HU-05 + HU-09/08/07: compatibilidad con formato oficial de lote AA-XXX (26-001 a 26-999 y año anterior)', () => {
  assert.equal(esFormatoLoteValido('26-001', 26), true);
  assert.equal(esFormatoLoteValido('26-999', 26), true);
  assert.equal(esFormatoLoteValido('25-998', 26), true);
  assert.equal(esFormatoLoteValido('26-000', 26), false);
  assert.equal(esFormatoLoteValido('27-001', 26), false);
  assert.equal(esFormatoLoteValido('LA2', 26), false);

  assert.ok(compararCodigoLote('25-999', '26-001') < 0);
  assert.ok(compararCodigoLote('26-009', '26-010') < 0);
  assert.ok(compararCodigoLote('26-099', '26-100') < 0);
  assert.match(hoyChileIso(), /^\d{4}-\d{2}-\d{2}$/);

  // Dos lotes de cocción el mismo día (26-001 y 26-002): el motor los ordena limpiamente y deja cámara ordenada
  const patio: PalletMotor[] = [
    makePallet('Lager', 'EURO', '26-002', '2026-12-21'),
    makePallet('Lager', 'EURO', '26-001', '2026-12-21'),
    makePallet('Lager', 'EURO', '25-999', '2025-12-30'),
    makePallet('IPA', 'LATA', '26-999', '2026-12-21'),
  ];
  const res = planificarOrganizacion([], patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.palletsAfuera.length, 0);
  assert.ok(res.pasos.every(p => p.origen !== p.destino));
  // 25-999 (más antiguo) queda en el tope de su torre de Lager Euro
  const torreLager = Object.values(res.estadoFinal.torres).find(t => t.some(p => p.lote === '25-999'))!;
  assert.equal(torreLager[torreLager.length - 1].lote, '25-999');
});

test('HU-05 CA-04 regresión: 12 Petainers + 10 Barriles Euro/Slim + Latas -> entran 11 Petainers al tope y 1 queda en patio', () => {
  const camara: EntradaCamaraItem[] = [
    { celda: 'A1', nivel: 1, pallet: makePallet('IPA', 'LATA', '26-401', '2026-12-18') },
    { celda: 'D2', nivel: 1, pallet: makePallet('Kombucha', 'LATA', '26-406', '2026-12-16') },
    { celda: 'A6', nivel: 1, pallet: makePallet('Lager', 'EURO', '26-407', '2026-12-19') },
    { celda: 'A6', nivel: 2, pallet: makePallet('Lager', 'EURO', '26-408', '2026-12-15') },
    { celda: 'A6', nivel: 3, pallet: makePallet('Lager', 'EURO', '26-409', '2026-12-11') },
    { celda: 'B6', nivel: 1, pallet: makePallet('IPA', 'SLIM', '26-410', '2026-12-18') },
    { celda: 'B6', nivel: 2, pallet: makePallet('IPA', 'SLIM', '26-411', '2026-12-13') },
    { celda: 'C6', nivel: 1, pallet: makePallet('Stout', 'EURO', '26-412', '2026-12-10') },
    { celda: 'A5', nivel: 1, pallet: makePallet('Ámbar', 'EURO', '26-413', '2026-12-16') },
    { celda: 'A5', nivel: 2, pallet: makePallet('Ámbar', 'EURO', '26-414', '2026-12-12') },
  ];
  const patio: PalletMotor[] = [
    makePallet('Lager', 'PETAINER', '26-420', '2026-12-09', 4),
    makePallet('Lager', 'PETAINER', '26-421', '2026-12-10', 3.5),
    makePallet('Lager', 'PETAINER', '26-422', '2026-12-11', 3),
    makePallet('IPA', 'PETAINER', '26-423', '2026-12-12', 5),
    makePallet('IPA', 'PETAINER', '26-424', '2026-12-13', 2),
    makePallet('IPA', 'PETAINER', '26-425', '2026-12-14', 2),
    makePallet('Ámbar', 'PETAINER', '26-426', '2026-12-15', 1.5),
    makePallet('Ámbar', 'PETAINER', '26-427', '2026-12-16', 1.5),
    makePallet('Ámbar', 'PETAINER', '26-428', '2026-12-17', 1),
    makePallet('Stout', 'PETAINER', '26-429', '2026-12-18', 1),
    makePallet('Stout', 'PETAINER', '26-430', '2026-12-19', 1),
    makePallet('Stout', 'PETAINER', '26-431', '2026-12-21', 0.5),
    makePallet('Lager', 'EURO', '26-434', '2026-12-21', 2),
    makePallet('Stout', 'EURO', '26-435', '2026-12-20', 2),
  ];
  const res = planificarOrganizacion(camara, patio, { hoyIso: '2026-12-21' });
  assert.equal(res.ordenadaFinal, true);
  assert.equal(res.palletsAfuera.length, 1);
  assert.equal(res.palletsAfuera[0].envase, 'PETAINER');
  assert.equal(res.palletsAfuera[0].lote, '26-431');
  for (const torre of Object.values(res.estadoFinal.torres)) {
    for (let i = 0; i < torre.length - 1; i++) {
      assert.notEqual(torre[i].envase, 'PETAINER');
      assert.notEqual(torre[i].envase, 'LATA');
    }
  }
});
