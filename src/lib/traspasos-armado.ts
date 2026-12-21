export interface ArmadoLoteInput {
  idLote: number;
  cantidadCajas: number;
}

export interface PalletPlanificado {
  idLote: number;
  cantidadCajas: number;
}

// HU-18 CA-07 y CA-08: arma pallets completos hasta maxCajasPorPallet (72) más un pallet
// adicional con el sobrante, sin mezclar nunca lotes distintos en un mismo pallet.
export function planificarPalletsDesdeBodega2(
  items: ArmadoLoteInput[],
  maxCajasPorPallet: number,
): PalletPlanificado[] {
  if (!Number.isInteger(maxCajasPorPallet) || maxCajasPorPallet <= 0) {
    throw new Error('El máximo de cajas por pallet debe ser un entero positivo.');
  }
  const plan: PalletPlanificado[] = [];
  for (const item of items) {
    if (!Number.isInteger(item.cantidadCajas) || item.cantidadCajas <= 0) {
      throw new Error('La cantidad de cajas debe ser un entero mayor que cero.');
    }
    let restante = item.cantidadCajas;
    while (restante > 0) {
      const cantidadCajas = Math.min(restante, maxCajasPorPallet);
      plan.push({ idLote: item.idLote, cantidadCajas });
      restante -= cantidadCajas;
    }
  }
  return plan;
}
