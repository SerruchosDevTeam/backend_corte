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
export const crearPallet = async (req: Request, res: Response): Promise<void> => {
    try {
        // 1. Extraemos los datos del Frontend. 
        const {
            cantidadCajas,
            codigoLoteNuevo,
            fechaProducida,
            estilo,
            envase,
            posicion,
        } = req.body;

        // 2. Validación (ajustada a los nombres correctos)
        if (!cantidadCajas || !codigoLoteNuevo || !fechaProducida || !estilo || !envase || !posicion) {
            res.status(400).json({ 
                success: false, 
                error: 'Faltan campos para crear el pallet y el lote' 
            });
            return;
        }

        const normalizar = (valor: string) => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const nombreEstilo = normalizar(String(estilo));
        const nombreEnvase = normalizar(String(envase));

        const cerveza = await prisma.tipoCerveza.findMany({ where: { activo: true } });
        const cervezaEncontrada = cerveza.find(c => normalizar(c.nombreCerveza) === nombreEstilo);
        const envases = await prisma.tipoEnvase.findMany({ where: { activo: true } });
        const envaseEncontrado = envases.find(e => {
            const nombre = normalizar(e.nombreEnvase);
            return nombreEnvase === 'lata'
                ? nombre.includes('lata')
                : nombre.includes('barril');
        });

        if (!cervezaEncontrada || !envaseEncontrado) {
            res.status(400).json({ success: false, error: 'Estilo o tipo de envase no encontrado' });
            return;
        }

        const fila = ['A', 'B', 'C', 'D'][Number(posicion.row)];
        const columna = String(Number(posicion.col) + 1);
        const nivel = Number(posicion.nivel ?? 1);
        const bodegaPrincipal = await prisma.bodega.findFirst({
            where: { tipo: 'CAMARA_FRIO_1' },
            select: { idBodega: true },
        });

        const posicionEncontrada = bodegaPrincipal ? await prisma.posicion.findFirst({
            where: { idBodega: bodegaPrincipal.idBodega, fila, columna, nivel },
        }) : null;

        if (!posicionEncontrada) {
            res.status(400).json({ success: false, error: 'La posición seleccionada no existe' });
            return;
        }

        const fechaProducidaDate = new Date(fechaProducida);
        const fechaVencimiento = new Date(fechaProducidaDate);
        fechaVencimiento.setDate(fechaVencimiento.getDate() + cervezaEncontrada.vidaUtil);

        const nuevoPallet = await prisma.$transaction(async (tx) => {
            const pallet = await tx.pallet.create({
                data: {
                    cantidadProductos: Number(cantidadCajas),
                    fechaVencimiento,
                    fechaCreacion: new Date(),
                    fechaIngreso: new Date(),
                    estado: 'EN_CAMARA',
                    tipoEnvase: { connect: { idEnvase: envaseEncontrado.idEnvase } },
                    lote: {
                        create: {
                            codigoLote: codigoLoteNuevo,
                            fechaProducida: fechaProducidaDate,
                            tipoCerveza: { connect: { idCerveza: cervezaEncontrada.idCerveza } },
                        },
                    },
                },
            });

            await tx.palletPosicion.create({
                data: {
                    idPallet: pallet.idPallet,
                    idPosicion: posicionEncontrada.idPosicion,
                    cantidad: Number(cantidadCajas),
                    fechaIngreso: new Date(),
                },
            });

            return pallet;
        });

        res.status(201).json({ success: true, data: nuevoPallet });

    } catch (error) {
        console.error('Error:', error);
        res.status(500).json({ success: false, error: 'Error interno' });
    }
};