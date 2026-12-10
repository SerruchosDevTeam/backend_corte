# C.O.R.T.E.-backend
BackEnd del Proyecto CORTE

**Instalación y desarrollo local:** ver la guía oficial en el repo nexo:
[NEXO-C.O.R.T.E/INSTALACION.md](https://github.com/SerruchosDevTeam/NEXO-C.O.R.T.E/blob/main/INSTALACION.md)


### Organización del backend

El flujo de los endpoints es `ruta y middlewares → controlador → servicio → Prisma`.

- `src/routes/`: registra métodos, rutas, middlewares y controladores. No contiene consultas ni reglas de negocio.
- `src/middlewares/`: autenticación, validación compartida y autorización. Los controles que necesitan datos delegan en un servicio.
- `src/controllers/`: recibe `req`, valida la entrada con los esquemas y traduce resultados o errores a respuestas HTTP. Conserva los códigos y formatos que consume el frontend.
- `src/schemas/`: esquemas Zod y tipos de entrada derivados. Las comprobaciones simples de parámetros permanecen en los controladores.
- `src/services/`: reglas de negocio, consultas, transformaciones de datos y transacciones. Recibe valores concretos, devuelve datos o lanza errores; no depende de Express ni recibe `req`/`res`.
- `src/lib/`: cliente Prisma compartido, mapeos y utilidades de respuestas y errores.
- `scripts/`: utilidades que se ejecutan manualmente. `ejemplo-prisma.ts` crea datos de demostración; no forma parte del servidor.

Ejemplo: `POST /api/usuarios` se registra en `routes/usuarios.ts`, pasa por autenticación y autorización, llama a `createUsuario` en `controllers/usuarios.controller.ts` y delega la creación en `services/usuarios.service.ts`. Las reglas del último jefe activo y los reintentos de transacciones están en `services/user-state.service.ts`; las operaciones de cámara están en `services/pallet-operations.service.ts`.

Un endpoint que solo devuelve datos ya disponibles, como `/api/auth/me`, responde desde su controlador sin una consulta artificial a un servicio. Las transacciones que confirman varios cambios permanecen completas en los servicios.

Para agregar un endpoint, registrar su controlador en la ruta correspondiente, definir su validación y colocar las reglas y consultas en el servicio del módulo. Actualizar también el listado de inicio de `src/index.ts` y el contrato de rutas de `tests/endpoints.test.ts`.

Verificación local: `npm run build` y `npm test`. Las pruebas habituales sustituyen el acceso a la BD y no escriben datos reales. La prueba MySQL es optativa y se omite salvo que se indique `RUN_DB_TESTS=1`.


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
son Ayudante, Encargado de calidad y Personal de reparto. No se requieren cambios de esquema.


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

### Despacho individual completo o parcial

`POST /api/pallets/:id/despacho` recibe `{ destino, cantidad? }`. La cantidad debe ser un número entero positivo que no supere el saldo vigente; omitirla conserva el despacho completo. La respuesta incluye `data.guardado`, `data.cantidadDespachada` y `data.saldo`. Un parcial actualiza ambas cantidades y conserva el pallet en cámara; una salida completa conserva la transición a `EN_CAMION` y libera la posición. Cantidades inválidas devuelven 400 y conflictos concurrentes devuelven 409 sin confirmar cambios. El despacho múltiple sigue enviando pallets completos.

La grilla de cámara entrega `fechaIngreso` del pallet junto con `fechaVencimiento`, para ordenar la salida por vencimiento, ingreso e ID numérico.

## HU-04 — Ingreso masivo a Patio

`POST /api/warehouses/locations/patio/ingresos` requiere una sesión activa.
Registra entre 1 y 999 pallets en un lote nuevo o existente, con el mismo envase
y cantidad por pallet (1–60) dentro de cada ingreso. Si el lote ya existe en
Patio o Cámara, conserva su cerveza y fecha de envasado; los pallets nuevos
pueden tener otro envase y cantidad. El lote, los nuevos pallets, su ubicación
en Patio y sus notas se guardan en una única transacción. Otra cerveza para el
mismo ID devuelve 409; los datos inválidos devuelven 400. La respuesta contiene
solo las filas de los pallets creados en ese ingreso.

Las imágenes son una vista previa temporal en el frontend: no se envían ni se
persisten. El contrato rechaza el campo `fotos`.

`GET /api/warehouses/locations/patio/pallets/:id` devuelve los datos y notas de
calidad del pallet indicado, ordenadas de la más reciente a la más antigua. Solo
acepta pallets ubicados en Patio; requiere una sesión activa. Permite consultar
la nota de cada pallet sin mezclarla con la de otros pallets del mismo lote.

`POST /api/pallets` también permite ingresar otro pallet con un ID de lote ya
registrado en Cámara o Patio. El pallet nuevo conserva la cerveza y la fecha de
envasado del lote existente, pero puede tener otro envase y cantidad. Si la
cerveza elegida no coincide, devuelve 409. No se requieren columnas nuevas.

### Actualizar una instalación existente

1. Desplegar el backend de HU-04 y regenerar Prisma (`npm run db:generate`).
2. Desplegar el frontend complementario, que envía solamente los datos.
3. Solo si se probó la versión anterior con fotos persistidas, ejecutar
   `npm run db:remove-lote-fotos` contra la base correspondiente. El script elimina
   únicamente la columna `lote.fotos` y su contenido, conservando lotes y pallets;
   si no existe, no modifica nada. No se requiere añadir columnas para HU-04.

No usar reset ni seed para actualizar datos existentes.

Verificación: `npm test`, `npm run build` y
`RUN_DB_TESTS=1 node --import tsx --test tests/patio-ingreso-db.test.ts`.
La prueba MySQL revierte sus escrituras; requiere una base configurada con Patio,
una cerveza, un envase Barril y un usuario activo.

## HU-12 — Edición por pallet y reorganización

- `GET /api/pallets/permisos`: consulta permisos actuales de la cuenta activa.
- `GET /api/pallets/:id/edicion`: devuelve datos, catálogos, número de pallets del lote y revisiones del pallet y del lote.
- `PUT /api/pallets/:id/datos`: recibe `alcance` (`pallet` o `lote`) y actualiza
  cerveza, envase, cantidad (1–60), fecha de envase y una nota opcional.
  Requiere las revisiones recibidas al abrir.
- `GET /api/warehouses/locations/:location/pallets/:id`: amplía el detalle de HU-04 a `bodega-2`, con la fecha de envase individual.

Jefe de planta y Encargado de calidad pueden editar y reorganizar. Los IDs, el lote asociado,
el estado y la posición no se reciben como campos editables.
La cerveza sigue siendo un atributo compartido del lote.
Con alcance `pallet`, solo se editan envase, cantidad, fecha de envase y nota
del pallet seleccionado; la cerveza se conserva. Con alcance `lote`, los valores
del formulario se aplican a **todos los pallets activos del lote**, incluida la cerveza.
Los pallets en estado `ELIMINADO` se excluyen de la edición.
Este alcance exige que todos estén disponibles en Cámara, Patio o Bodega 2; se
verifican las revisiones y las reglas de envase de cada posición antes de guardar.
La cantidad se sincroniza con `pallet_posicion` en la misma
transacción; una nota se añade en `nota_calidad` por cada pallet afectado. Los movimientos de cámara
siguen usando `POST /api/pallets/reorganizar`, que recibe la posición final de cada
pallet que cambió y valida la distribución resultante: ocupación, apilamiento,
permisos y cambios concurrentes. Los pasos intermedios no se envían ni se guardan. Las fotos continúan sin persistencia.

La fecha de envase individual se conserva temporalmente en `auditoria`, con
`entidad = 'pallet'`, `accion = 'FECHA_ENVASADO'`, `id_entidad` igual al ID del
pallet y `detalle` en formato `AAAA-MM-DD`. Se usa la entrada de mayor `id_log`;
si no existe, se utiliza `lote.fecha_producida`. Una corrección desplaza el
vencimiento por la misma cantidad de días; si cambia la cerveza, se recalcula
según su vida útil. La fecha de ingreso original no se modifica. No se deben
eliminar estos registros de auditoría: son necesarios para recuperar la fecha
individual. Cuando se añada una columna a `pallet`, será necesario migrar la
última corrección de cada pallet antes de retirar este mecanismo.

### Retirar columnas individuales de una instalación existente

Con `DATABASE_URL` apuntando a la base correcta, antes de iniciar esta versión:

```sh
npm run db:remove-pallet-edit-overrides
npm run db:generate
npm run build
```

El primer comando es idempotente. Comprueba que los valores individuales coincidan
con los del lote y, si encuentra diferencias, se detiene sin borrar datos. Después
retira la relación y las columnas `id_cerveza_individual` y
`fecha_envasado_individual`. No elimina pallets ni lotes.

### Registro de actividad

Cada edición guardada crea una fila en `auditoria` con `accion = 'EDITAR'`,
`id_entidad` igual al pallet abierto y un `detalle` JSON con lote, cerveza,
envase, cantidad, alcance, número de pallets y la lista de cambios
(`campo`, `antes`, `despues`). En una edición de lote, un campo con valores
distintos entre pallets se registra como `varios`. Si no cambia ningún campo
ni se agrega una nota, no se registra nada.

Eliminar un pallet de Patio guarda `ELIMINAR` con lote, cerveza, envase y
cantidad. `GET /api/actividad` muestra `INGRESO_PATIO`, `EDITAR` y `ELIMINAR`
como Ingreso, Edición y Eliminación. `FECHA_ENVASADO` y `PRESERVAR_*` son
datos de apoyo y no aparecen en el Registro.

Una revisión distinta devuelve 409 y exige volver a abrir el formulario. Los
campos inválidos o un envase incompatible con la posición devuelven 400. Si falla
cualquier escritura, la transacción completa se revierte.

Verificación MySQL (datos temporales revertidos al finalizar):

```sh
RUN_DB_TESTS=1 node --import tsx --test tests/pallet-edit-db.test.ts tests/pallet-operations-db.test.ts
```

### HU-07 — Inventario completo

`GET /api/warehouses/inventory` requiere un JWT y una cuenta activa. Reúne los
pallets con posición actual en bodegas de tipo `CAMARA_FRIO_1`, `PATIO` y
`CAMARA_FRIO_2`, sin asumir IDs fijos. Los despachos sin posición actual siguen
consultándose en el historial de movimientos.

La respuesta estándar contiene `data.warehouses` (ID, nombre y tipo de las bodegas
configuradas) y `data.rows`. Cada fila incluye ID de pallet, lote, cerveza, nombre
completo y estado del envase, saldo en ubicación, estado del pallet, ID/nombre/tipo
de bodega, posición, `fechaEnvasado`, `fechaIngreso` y `vencimiento`. Las tres fechas
se envían como `YYYY-MM-DD`, respetando las columnas DATE de MySQL.

El frontend combina los filtros sobre esta lista. El endpoint no modifica
existencias, no crea ubicaciones y no cambia los contratos de inventarios por
ubicación ni la grilla de cámara. No requiere migraciones ni ejecutar el seed.

El PR del backend debe integrarse antes del frontend de HU-07. El PO revisa e
integra los cambios a `main`; la definición y ejecución posterior de casos de
prueba corresponde al QA del equipo.


## HU-09 — Patio sobre main y eliminación con trazabilidad

Se reutilizan la edición, permisos y registro de actividad de HU-12. El frontend
permite editar un pallet o todo el lote activo; la cerveza se corrige únicamente
para el lote completo. Las notas existentes se editan individualmente con control
de concurrencia; agregar notas nuevas sigue disponible desde Detalles.

`DELETE /api/pallets/:id/patio` solo acepta pallets disponibles en Patio. En una
misma transacción marca `pallet.estado = ELIMINADO`, libera la relación de ubicación
actual, registra auditoría `ELIMINAR` y un movimiento con origen en Patio y destino
lógico `Eliminado de Patio`. Conserva el pallet, lote, notas, alertas y movimientos
anteriores. No elimina la posición del catálogo. El historial muestra una sola
eliminación, sin contarla como despacho ni duplicarla con la auditoría.

### Máximo por envase y bloqueo de versión (HU-09 CA-03 y CA-09)

Agrega `tipo_envase.cantidad_maxima` (valores iniciales: Caja Latas 72, Barril Slim 14,
Barril Euro 16, Petainer 9; el Jefe de Planta los edita en Configuración) y la columna
`version` de `pallet` y `nota_calidad`. Es aditivo e idempotente, sin reset ni seed:

```sh
pnpm run db:limites-envase --comprobar
pnpm run db:limites-envase
pnpm run db:generate
```

### Actualizar el enum en una base existente

Configurar `DATABASE_URL` para la base de destino y ejecutar desde backend:

```sh
pnpm install --frozen-lockfile
pnpm run db:estado-eliminado --comprobar
pnpm run db:estado-eliminado
pnpm run db:generate
pnpm run build
```

`db:estado-eliminado` agrega únicamente `ELIMINADO` al enum de `pallet.estado`.
Si ya existe, no realiza cambios. Conserva los estados anteriores, el valor por
defecto, nulabilidad, codificación y comentario de la columna; no cambia filas.
La conexión debe tener permiso para ejecutar `ALTER TABLE`. La comprobación con
`--comprobar` solo consulta el estado del esquema. No requiere reset ni seed.

El cambio también está declarado en `prisma/schema.prisma`: para una base nueva,
`pnpm run db:push` crea el esquema con el enum actualizado. En el despliegue con
Docker, el arranque existente ejecuta `prisma db push`. Para bases existentes se
recomienda primero el comando específico anterior, que no sincroniza cambios
ajenos a este enum. No se incluyen credenciales ni configuración de un equipo.

### Verificación

```sh
pnpm test
pnpm run build
RUN_DB_TESTS=1 node --import tsx --test --test-concurrency=1 tests/*-db.test.ts
```

Las pruebas MySQL trabajan dentro de transacciones y revierten sus escrituras
al terminar; requieren los catálogos y una cuenta de desarrollo configurados.
La prueba de eliminación comprueba conservación de notas, alertas e historial,
registro de movimiento, exclusión del inventario y rechazo de una segunda baja.
Las pruebas del script cubren bases con y sin el nuevo estado.

El ID de lote conserva el formato `AA-001` a `AA-999`, usando el año de Chile.
Se extrae la parte del año de `Intl`, evitando los apóstrofos que algunas versiones
de Node agregan al formatear años de dos dígitos. Los errores de ingreso indican
el campo rechazado en lugar de un mensaje genérico.
