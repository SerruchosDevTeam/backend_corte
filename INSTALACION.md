# C.O.R.T.E. Backend — Guía de Instalación

Backend REST para el sistema **C.O.R.T.E.** de gestión de cámara frigorífica.  
Stack: **Node.js · Express 5 · TypeScript · Prisma ORM 5 · MySQL 8 (Docker)**

---

## 🚀 Opción 1: Ejecución 100% con Docker (Recomendada)

No necesitas tener Node.js ni npm instalados en tu computadora. Todo se compila y ejecuta dentro de contenedores Docker.

### 1. Levantar el Backend y la Base de Datos

Dentro de la carpeta `C.O.R.T.E.-backend`:

```bash
docker compose up -d --build
```

Esto iniciará:
* Contenedor `corte_mysql` (MySQL 8.0 en el puerto 3306).
* Contenedor `corte_backend` (Express API en el puerto 3001).

Las tablas de la base de datos se sincronizan automáticamente al iniciar gracias a `prisma db push`.

### 2. Cargar datos iniciales (Seed)

Para poblar la base de datos con los 23 pallets de prueba:

```bash
docker compose exec backend npm run db:seed
```

### 3. Verificar funcionamiento

```bash
curl http://localhost:3001/health
# {"status":"ok","timestamp":"..."}

curl http://localhost:3001/api/pallets
```

### 4. Detener los contenedores

```bash
docker compose down
```

---

## 🛠️ Opción 2: Desarrollo Local (Enfoque Híbrido)

Si prefieres ejecutar el código TypeScript directamente en tu máquina con recarga en caliente (`tsx watch`):

### Requisitos previos

| Herramienta | Versión mínima | Verificar con |
|-------------|---------------|---------------|
| Node.js | 18+ | `node --version` |
| npm | 9+ | `npm --version` |
| Docker | 24+ | `docker --version` |

### Pasos:

1. **Instalar dependencias:**
   ```bash
   npm install
   ```

2. **Configurar variables de entorno:**
   ```bash
   cp .env.example .env
   ```

3. **Levantar solo la base de datos en Docker:**
   ```bash
   docker compose up -d mysql
   ```

4. **Sincronizar tablas y poblar datos:**
   ```bash
   npm run db:push
   npm run db:seed
   ```

5. **Iniciar servidor en modo desarrollo:**
   ```bash
   npm run dev
   ```

---

## 🌐 Opción 3: Levantar todo el ecosistema (Raíz del proyecto)

Desde la carpeta raíz `NEXO-C.O.R.T.E`:

```bash
docker compose up -d --build
```

Esto levantará en conjunto:
* Base de datos MySQL (`corte-db` en puerto 3306).
* Backend Express (`corte-backend` en puerto 3001).
* Frontend Next.js (`corte-frontend` en puerto 3000).

---

## 📦 Endpoints disponibles

* `GET    /health` — Verificación de estado del servidor
* `GET    /api/pallets` — Listar todos los pallets
* `POST   /api/pallets` — Registrar nuevo pallet
* `PATCH  /api/pallets/:id` — Actualizar pallet
* `POST   /api/pallets/:id/despacho` — Despachar pallet
* `GET    /api/actividad` — Historial de actividades
* `POST   /api/actividad` — Registrar actividad
* `GET    /api/config` — Obtener configuración FIFO y temperaturas
* `PUT    /api/config` — Actualizar configuración
* `GET    /api/temperatura` — Última lectura del sensor
