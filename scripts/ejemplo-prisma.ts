import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

async function probarPrisma() {
    console.log("Iniciando prueba...");
    
    try {
        // 1. Primero necesitamos crear las relaciones obligatorias 
        // (La base de datos está vacía, no podemos asignar un Pallet al lote 1 si no existe)
        
        const nuevaCerveza = await prisma.tipoCerveza.create({
            data: {
                nombreCerveza: "Cerveza de Prueba",
                vidaUtil: 120,
                horasMaxFueraACamara: 24
            }
        });

        const nuevoLote = await prisma.lote.create({
            data: {
                idCerveza: nuevaCerveza.idCerveza,
                codigoLote: "LOTE-001",
                fechaProducida: new Date()
            }
        });

        const nuevoEnvase = await prisma.tipoEnvase.create({
            data: {
                nombreEnvase: "Barril 30L"
            }
        });

        // 2. Ahora sí podemos crear el Pallet conectándolo con los IDs recién creados
        const crearPallet = await prisma.pallet.create({
            data: {
                idLote: nuevoLote.idLote,
                idEnvase: nuevoEnvase.idEnvase,
                cantidadProductos: 50,
                fechaCreacion: new Date(),
                fechaIngreso: new Date(),
                fechaVencimiento: new Date('2027-12-31'),
            }
        });

        console.log("¡Éxito! Datos creados en MySQL:");
        console.dir(crearPallet, { depth: null });
        
    } catch (error) {
        console.error("Hubo un error:", error);
    } finally {
        await prisma.$disconnect();
    }
}

// Llamamos a la función para que el script se ejecute
probarPrisma();