# C.O.R.T.E.-backend
BackEnd del Proyecto CORTE

**Instalación y desarrollo local:** ver la guía oficial en el repo nexo:
[NEXO-C.O.R.T.E/INSTALACION.md](https://github.com/SerruchosDevTeam/NEXO-C.O.R.T.E/blob/main/INSTALACION.md)


### Administración de usuarios

La pantalla de usuarios consume el backend Express mediante
`NEXT_PUBLIC_API_URL` del frontend (por defecto `http://localhost:3001/api`).
El backend usa `DATABASE_URL` de su archivo `.env` para conectarse a MySQL.
Iniciar ambos proyectos con `npm run dev` en sus respectivas carpetas e
iniciar sesión como Jefe de planta para obtener el token de acceso.

- `GET /api/usuarios`: lista usuarios, cargo y estado; no devuelve contraseñas.
- `POST /api/usuarios`: crea una cuenta con los campos `rut`, `nombre`,
  `apellido`, `correo`, `telefono` e `id_tipo_usuario`. La contraseña inicial
  son los últimos cinco dígitos numéricos del RUT y se guarda con bcrypt.
- `PATCH /api/usuarios/:id/estado`: recibe `{ "estado": true }` o
  `{ "estado": false }` para activar o desactivar una cuenta. Impide desactivar al último jefe de planta activo. El frontend solicita confirmación antes de enviar el cambio.
  No se ofrece eliminación de usuarios.

Las rutas requieren `Authorization: Bearer <token>` y verifican en la BD
que la cuenta siga activa y pertenezca al cargo Jefe de planta.
Los tipos deben existir en `tipo_usuario`. La etiqueta «Jefe de plata» del
formulario se corresponde con «Jefe de planta» en la BD; las otras opciones
son Ayudante, Calidad y Personal de reparto. No se requieren cambios de esquema.


La edición usa `GET /api/usuarios/:id` y `PUT /api/usuarios/:id`.
El formulario envía los datos de creación, `apellido_materno`, `estado` y,
solo al cambiar la contraseña, `password` (mínimo 8 caracteres). La respuesta
incluye los apellidos separados y nunca la contraseña. Una contraseña vacía
no se envía, por lo que se conserva el hash anterior.

La pantalla de edición está en `/usuarios/:id/editar`. Guardar correctamente
o cancelar vuelve a `/usuarios`; los errores conservan los datos del formulario.

Pruebas de los controladores sin modificar la BD:
`node --require tsx/cjs --test tests/usuarios.test.ts`.


### Mi perfil e inventarios por ubicación

- `GET /api/profile` obtiene la cuenta identificada por el JWT; no acepta
  RUT ni ID de otra cuenta y no devuelve contraseñas.
- `PUT /api/profile` actualiza `correo` y `telefono`. Para cambiar contraseña,
  recibe `currentPassword` y `password` (12 a 72 caracteres, mayúscula,
  minúscula y número). El cargo, estado e identidad no se editan desde el perfil.
- `GET /api/warehouses/locations/patio/inventory` consulta posiciones de
  bodegas de tipo `PATIO`.
- `GET /api/warehouses/locations/bodega-2/inventory` consulta posiciones de
  bodegas de tipo `CAMARA_FRIO_2`.

Estas rutas requieren un JWT y una cuenta activa. Los inventarios muestran
los pallets posicionados y el nombre completo del tipo de envase; no son un
registro separado de envases vacíos. No crean bodegas, posiciones ni datos
ficticios. Una ubicación sin pallets muestra una tabla vacía. Las páginas
`/patio` y `/bodega-2` actualizan sus datos cada 30 segundos y al recuperar
el foco, y permiten actualizar manualmente.

`/mi-perfil` usa `src/components/perfil/MiPerfilView.tsx`; los inventarios
comparten `src/components/bodegas/InventarioUbicacion.tsx` en el frontend.

Pruebas: `node --require tsx/cjs --test tests/profile-inventory.test.ts tests/usuarios.test.ts`.

La edición también impide cambiar el cargo del último jefe de planta activo.
Ambas operaciones usan una transacción Serializable con reintento de conflictos.

### Configuración

`/api/config` requiere un token Bearer y un jefe de planta activo, verificado en la BD.

- `GET /envases`, `POST /envases`, `PUT /envases/:id`: nombre y estado (`nombreEnvase`, `activo`).
- `GET /cervezas`, `POST /cervezas`, `PUT /cervezas/:id`: nombre, vida útil en días, máximo fuera de cámara en horas y estado (`nombreCerveza`, `vidaUtil`, `horasMaxFueraACamara`, `activo`).
- `GET /alertas`, `POST /alertas`, `PUT /alertas/:clave`: catálogo de reglas de stock mínimo/máximo, vencimiento y orden FEFO/FIFO.

Los catálogos usan `tipo_envase` y `tipo_cerveza`; no requieren migraciones ni ejecutar nuevamente el seed. Los registros se desactivan sin borrar sus relaciones históricas. Cambiar la vida útil no recalcula el vencimiento de pallets existentes.

Las reglas de alertas se almacenan como JSON en `parametro`, bajo claves `CONFIG_ALERTA_…`. Las cuatro reglas iniciales aparecen sin configurar/inactivas hasta guardarlas. Este catálogo no está conectado aún a la evaluación automática de alertas ni reemplaza los parámetros operativos anteriores. La tabla de permisos del frontend muestra los accesos actuales a las secciones por cargo y es solo de consulta.

Pruebas: `node --import tsx --test tests/*.test.ts`.
