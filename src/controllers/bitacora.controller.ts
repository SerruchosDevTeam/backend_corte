import { RequestHandler } from 'express';
import { sendSuccess, sendError } from '../lib/apiResponse';
import { listBitacora } from '../services/bitacora.service';

const numero = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const fecha = (v: unknown) => {
  if (typeof v !== 'string') return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export const getBitacora: RequestHandler = async (req, res) => {
  try {
    const q = req.query;
    const data = await listBitacora({
      idUsuario: numero(q.idUsuario),
      accion: typeof q.accion === 'string' ? q.accion : undefined,
      entidad: typeof q.entidad === 'string' ? q.entidad : undefined,
      desde: fecha(q.desde),
      hasta: fecha(q.hasta),
      page: numero(q.page),
      pageSize: numero(q.pageSize),
    });
    return sendSuccess(res, data);
  } catch (error) {
    console.error('Error al obtener la bitácora:', error);
    return sendError(res, 'No se pudo obtener la bitácora', 500);
  }
};