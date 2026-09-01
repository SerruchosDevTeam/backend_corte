# C.O.R.T.E. Backend — Guía de Instalación

Backend REST para el sistema **C.O.R.T.E.** de gestión de cámara frigorífica.  
Stack: **Node.js · Express 5 · TypeScript · Prisma ORM 5 · MySQL 8 (Docker)**

---

## Requisitos previos

| Herramienta | Versión mínima | Verificar con |
|-------------|---------------|---------------|
| Node.js | 18+ | `node --version` |
| npm | 9+ | `npm --version` |
| Docker | 24+ | `docker --version` |
| Docker Compose | v2+ | `docker compose version` |

---

## 1. Clonar el repositorio

```bash
git clone https://github.com/GiornoGiors/C.O.R.T.E.-backend.git
cd C.O.R.T.E.-backend
```

---

## 2. Instalar dependencias

```bash
npm install
```

Si npm bloquea los scripts de instalación de Prisma, apruébalos manualmente:

```bash
npm install-scripts approve @prisma/client
npm install-scripts approve prisma
npm install-scripts approve @prisma/engines
```

> ⚠️ **Importante:** Si al correr el servidor aparece `Cannot find module 'dotenv/config'`,
> instala dotenv manualmente:
> ```bash
> npm install dotenv
> ```

---

## 3. Configurar variables de entorno

```bash
cp .env.example .env
```

El `.env` ya tiene los valores correctos para desarrollo local con Docker:

```env
PORT=3001
DATABASE_URL="mysql://root:corte_root_2024@localhost:3306/corte_db"
FRONTEND_URL=http://localhost:3000
```

---

## 4. Permisos de Docker (solo la primera vez)

Si `docker compose` da `permission denied`, ejecuta esto **una sola vez** y luego **abre una terminal nueva**:

```bash
sudo usermod -aG docker $USER
```

> **No uses `newgrp docker`** — en shells como `fish` o `zsh` puede causar que los comandos
> siguientes no se ejecuten correctamente. Simplemente abre una terminal nueva después del `usermod`.

Verifica que el grupo esté activo:
```bash
groups   # debe mostrar "docker" en la lista
```

---

## 5. Levantar MySQL con Docker

Ejecuta en una terminal donde ya tengas permisos de Docker:

```bash
docker compose up -d
```

Deberías ver:
```
✔ Container corte_mysql   Started
```

Espera ~10 segundos para que MySQL inicialice.

---

## 6. Crear las tablas

```bash
npm run db:push
```

Esto sincroniza el schema de Prisma con la base de datos sin necesidad de una "shadow database".

> ℹ️ **¿Por qué `db:push` y no `db:migrate`?**  
> `prisma migrate dev` requiere permisos para crear una base de datos auxiliar ("shadow DB").
> Con el usuario de Docker configurado por defecto, `db:push` es más directo para desarrollo local.

---

## 7. Cargar datos iniciales

```bash
npm run db:seed
```

Carga 23 pallets + 8 registros de actividad + configuración FIFO por defecto.

Deberías ver:
```
🌱  Seeding database...
✅  23 pallets creados
✅  8 entradas de actividad creadas
✅  Config creada
✅  Temperatura inicial creada
🎉  Seed completado exitosamente!
```

---

## 8. Iniciar el servidor

```bash
npm run dev
```

Deberías ver:
```
🍺  C.O.R.T.E. Backend corriendo en http://localhost:3001
📦  Endpoints disponibles:
    GET    /api/pallets
    POST   /api/pallets
    PATCH  /api/pallets/:id
    POST   /api/pallets/:id/despacho
    GET    /api/actividad
    POST   /api/actividad
    GET    /api/config
    PUT    /api/config
    GET    /api/temperatura
    GET    /health
```

---

## 9. Verificar que funciona

```bash
curl http://localhost:3001/health
# {"status":"ok","timestamp":"..."}

curl http://localhost:3001/api/temperatura
# {"temperatura":2.1}

curl http://localhost:3001/api/pallets | python3 -m json.tool | head -20
```

---

## 10. Conectar el frontend

En el repositorio `Frontend_C.O.R.T.E`, crea `.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:3001/api
```

Luego reinicia el servidor Next.js (`npm run dev` en el frontend).

---

## Scripts disponibles

```bash
npm run dev          # Servidor Express en modo desarrollo (hot-reload)
npm run build        # Compilar TypeScript a dist/
npm run start        # Iniciar servidor compilado (producción)

npm run db:push      # Sincronizar schema con la BD (desarrollo)
npm run db:migrate   # Crear migraciones SQL versionadas
npm run db:seed      # Cargar datos iniciales
npm run db:studio    # Abrir Prisma Studio (UI visual de la BD en el navegador)
npm run db:reset     # Borrar todo y recrear desde cero
npm run db:generate  # Regenerar el Prisma Client después de cambiar schema
```

---

## Solución de problemas

### `permission denied` al usar Docker
```bash
sudo usermod -aG docker $USER
# Abre una terminal nueva
docker compose up -d
```

### `Cannot find module 'dotenv/config'`
```bash
npm install dotenv
```

### `spawn tsx ENOENT` al correr el seed
El seed usa el binario local de tsx. Verifica que el script en `package.json` sea:
```json
"seed": "./node_modules/.bin/tsx prisma/seed.ts"
```

### MySQL no responde (`P1001: Can't reach database server`)
```bash
docker compose up -d        # Levantar el contenedor
docker ps | grep corte      # Verificar que esté corriendo
docker logs corte_mysql     # Ver logs si hay error
```

### Error al hacer seed: registros duplicados
```bash
npm run db:reset    # Borra todo y recrea desde cero
```

### Aviso de actualización de Prisma (`Update available 5.22.0 -> 8.0.0-rc.12`)
Ignóralo — la versión 8 es una **RC** del nuevo Prisma Platform, completamente diferente al ORM.  
Usamos intencionalmente **Prisma ORM 5.22.0**.

---

## Estructura del proyecto

```
C.O.R.T.E.-backend/
├── prisma/
│   ├── schema.prisma          # Modelos de base de datos (tablas MySQL)
│   └── seed.ts                # Datos iniciales (23 pallets del mock)
├── src/
│   ├── index.ts               # Servidor Express + CORS + rutas
│   ├── lib/
│   │   ├── prisma.ts          # Singleton PrismaClient
│   │   └── mappers.ts         # Conversión tipos Prisma ↔ frontend
│   ├── controllers/
│   │   ├── pallets.controller.ts
│   │   ├── actividad.controller.ts
│   │   ├── config.controller.ts
│   │   └── temperatura.controller.ts
│   └── routes/
│       ├── pallets.ts
│       ├── actividad.ts
│       ├── config.ts
│       └── temperatura.ts
├── docker-compose.yml         # MySQL 8.0 con volumen persistente
├── .env                       # Variables locales (NO commitear)
├── .env.example               # Plantilla pública
├── tsconfig.json
└── package.json
```
