import { Request, Response } from 'express';
import { ServiceError } from '../lib/service-error';
import * as palletService from '../services/pallet.service';

export const getListaIngresos = async (_req: Request, res: Response) => {
  try { res.json({ success: true, data: await palletService.listIngresos() }); }
  catch (error) {
    console.error('Error al obtener lista de ingresos:', error);
    res.status(500).json({ success: false, error: 'Error interno del servidor' });
  }
};

export const crearPallet = async (req: Request, res: Response): Promise<void> => {
  try {
    const { cantidadCajas, codigoLoteNuevo, fechaProducida, estilo, envase, posicion, nota } = req.body ?? {};
    if (!cantidadCajas || !codigoLoteNuevo || !fechaProducida || !estilo || !envase || !posicion) {
      res.status(400).json({ success: false, error: 'Faltan campos para crear el pallet y el lote' });
      return;
    }
    const nuevoPallet = await palletService.createPallet({ cantidadCajas, codigoLoteNuevo, fechaProducida, estilo, envase, posicion, nota }, req.user!.idUsuario);
    res.status(201).json({ success: true, data: nuevoPallet });
  } catch (error) {
    if (error instanceof ServiceError) {
      res.status(error.status).json({ success: false, error: error.message });
      return;
    }
    console.error('Error:', error);
    res.status(500).json({ success: false, error: 'Error interno' });
  }
};
