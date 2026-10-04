// Reglas físicas de la Cámara 1 (grilla A–D × 1–6, índices desde 0).
// Las comparten el ingreso y la reorganización para validar igual en ambos.

/** Latas en las columnas 1–3 y barriles en 4–6 (filas A–C); en D solo D3, y D2 para latas. */
export const zonaValida = (row: number, col: number, lata: boolean) =>
  row === 3 ? col === 2 || (col === 1 && lata) : row >= 0 && row < 3 && (lata ? col >= 0 && col <= 2 : col >= 3 && col <= 5);

/** Máximo de niveles de la torre: B4 llega a 3; C4 y D3 a 2; el resto a 4. */
export const maxNivelesTorre = (row: number, col: number) =>
  row === 1 && col === 3 ? 3 : (row === 2 && col === 3) || (row === 3 && col === 2) ? 2 : 4;
