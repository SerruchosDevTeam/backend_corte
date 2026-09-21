import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';

function calcularEstadoFifo(fechaVencimiento: Date): 'Crítico' | 'Preventivo' | 'Óptimo' {
    const hoy = new Date();
    const diasParaVencer = Math.ceil((fechaVencimiento.getTime() - hoy.getTime()) / (1000 * 3600 * 24));

    if (diasParaVencer <= 7) return 'Crítico'; // Menos de una semana
    if (diasParaVencer <= 14) return 'Preventivo'; // Menos de dos semanas
    return 'Óptimo';
}

export const getListaIngresos = async (req: Request, res: Response) => {
    try {
        // Consultamos pallets activos, incluyendo datos de lote, cerveza y posición
        const palletsBd = await prisma.pallet.findMany({
            where: { estado: 'EN_CAMARA' }, // Solo los que están stock
            include: {
                lote: {
                    include: {
                        tipoCerveza: true // Para obtener el nombre del estilo
                    }
                },
                posicionActual: {
                    include:{
                        posicion: true // Para obtener el nombre físico (ej: A1)
                    }
                }
            },
            orderBy: { fechaIngreso: 'desc' } // Orden predeterminado: más nuevos primero
        });

        // Mapeamos el formato de Prisma al formato exacto que espera el Frontend
        const ingresosFormateados = palletsBd.map(p => {
            const posicionData = p.posicionActual?.posicion;

            return {
                id: p.idPallet,
                lote: p.lote?.codigoLote ?? 'S/L',
                estilo: p.lote?.tipoCerveza?.nombreCerveza ?? 'Desconocido',
                fechaIngreso: p.fechaIngreso.toISOString().split('T')[0], // Solo YYYY-MM-DD
                cajas: p.cantidadProductos,
                // Calculamos FIFO dinámicamente basado en la fecha de vencimiento de la BD
                fifo: calcularEstadoFifo(p.fechaVencimiento),
                posicion: posicionData ? `${posicionData.fila}${posicionData.columna}` : 'P-END'
            };
        });

        res.json({ success: true, data: ingresosFormateados });
    } catch (error) {
        console.error('Error al obtener lista de ingresos:', error);
        res.status(500).json({ success: false, error: 'Error interno del servidor' });
    }
};