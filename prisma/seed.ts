import { PrismaClient, EstadoPallet, TipoBodega, PrioridadAlerta, EstadoAlerta } from '@prisma/client';
import { fakerES as faker } from '@faker-js/faker';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Iniciando el borrado y seeding de la base de datos...');

  // 1. Limpiar la BD para no tener conflictos
  // Orden importante por las Foreign Keys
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

  // 2. Crear Bodegas y Posiciones
  const bodega = await prisma.bodega.create({
    data: {
      nombre: 'Bodega Principal',
      tipo: TipoBodega.CAMARA_FRIO_1,
      capacidad: 500,
    },
  });

  const posiciones = [];
  let posCount = 1;
  for (let f = 1; f <= 5; f++) {
    for (let c = 1; c <= 6; c++) {
      if (posCount > 30) break;
      const pos = await prisma.posicion.create({
        data: {
          idBodega: bodega.idBodega,
          fila: `F${f}`,
          columna: `C${c}`,
          nivel: 1,
          espacioFisico: `Pos-${posCount}`,
        },
      });
      posiciones.push(pos);
      posCount++;
    }
  }

  // 3. Crear Roles y Usuarios
  const rolJefe = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Jefe de planta' } });
  const rolReparto = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Personal de reparto' } });
  const rolCalidad = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Calidad' } });
  const rolAyudante = await prisma.tipoUsuario.create({ data: { nombreTipo: 'Ayudante' } });

  const roles = [rolJefe, rolReparto, rolCalidad, rolAyudante];

  // Hashear contraseñas con bcrypt (Capa de Seguridad 1)
  const passYanet = await bcrypt.hash('123', 10);
  const passDummy = await bcrypt.hash('password123', 10);

  const usuarios = [];

  // Usuario 1: Yanet Cares (Jefe de Planta)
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
  usuarios.push(yanet);

  // Usuarios adicionales aleatorios con contraseña segura
  for (let i = 0; i < 28; i++) {
    const usr = await prisma.usuario.create({
      data: {
        rut: `${faker.number.int({ min: 10000000, max: 25000000 })}-${faker.number.int({ min: 0, max: 9 })}`,
        nombre: faker.person.firstName(),
        apellidoPaterno: faker.person.lastName(),
        apellidoMaterno: faker.person.lastName(),
        correo: faker.internet.email(),
        contrasena: passDummy,
        telefono: faker.phone.number(),
        idTipoUsuario: roles[faker.number.int({ min: 0, max: roles.length - 1 })].idTipoUsuario,
      },
    });
    usuarios.push(usr);
  }


  // 4. Crear Cervezas, Envases y Lotes
  const estilos = ['IPA', 'Stout', 'Lager', 'Ambar', 'Kombucha'];
  const cervezas = await Promise.all(estilos.map(e =>
    prisma.tipoCerveza.create({
      data: {
        nombreCerveza: e,
        vidaUtil: faker.number.int({ min: 30, max: 120 }),
        horasMaxFueraACamara: 24
      }
    })
  ));

  const envasesNombres = ['Barril 30L', 'Barril 50L', 'Caja Latas', 'Petainer'];
  const envases = await Promise.all(envasesNombres.map(e =>
    prisma.tipoEnvase.create({ data: { nombreEnvase: e } })
  ));

  const lotes = [];
  for (let i = 1; i <= 30; i++) {
    const lote = await prisma.lote.create({
      data: {
        idCerveza: cervezas[faker.number.int({ min: 0, max: cervezas.length - 1 })].idCerveza,
        codigoLote: `LOTE-${faker.string.alphanumeric(6).toUpperCase()}`,
        fechaProducida: faker.date.recent({ days: 30 })
      }
    });
    lotes.push(lote);
  }

  // 5. Crear Pallets (con IMAGEN)
  const pallets = [];
  const estadosPallet = Object.values(EstadoPallet);

  for (let i = 0; i < 30; i++) {
    const pallet = await prisma.pallet.create({
      data: {
        idLote: lotes[i].idLote,
        idEnvase: envases[faker.number.int({ min: 0, max: envases.length - 1 })].idEnvase,
        cantidadProductos: faker.number.int({ min: 10, max: 100 }),
        fechaCreacion: faker.date.recent({ days: 10 }),
        fechaIngreso: faker.date.recent({ days: 5 }),
        fechaVencimiento: faker.date.future({ years: 1 }),
        estado: estadosPallet[faker.number.int({ min: 0, max: estadosPallet.length - 1 })],
        imagen: faker.datatype.boolean() ? faker.image.urlLoremFlickr({ category: 'beer' }) : null,
      }
    });
    pallets.push(pallet);
  }

  // 6. Crear Movimientos y Alertas
  const prioridades = Object.values(PrioridadAlerta);
  for (let i = 0; i < 30; i++) {
    await prisma.movimiento.create({
      data: {
        idUsuario: usuarios[faker.number.int({ min: 0, max: usuarios.length - 1 })].idUsuario,
        idPallet: pallets[faker.number.int({ min: 0, max: pallets.length - 1 })].idPallet,
        idPosicionDestino: posiciones[i].idPosicion,
        fechaMovimiento: faker.date.recent(),
        cantidad: 1,
        destino: 'Cámara 1'
      }
    });

    await prisma.alerta.create({
      data: {
        idPallet: pallets[faker.number.int({ min: 0, max: pallets.length - 1 })].idPallet,
        tipoAlerta: 'FEFO_WARNING',
        mensaje: faker.lorem.sentence(),
        prioridad: prioridades[faker.number.int({ min: 0, max: prioridades.length - 1 })],
        estado: EstadoAlerta.PENDIENTE,
        fechaCreacion: new Date()
      }
    });
  }

  console.log('¡Seed finalizado exitosamente! 🚀');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
