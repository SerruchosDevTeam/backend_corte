# ── Etapa 1: Dependencias y Build ──────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Dependencias requeridas por el motor de Prisma en Alpine Linux
RUN apk add --no-cache openssl libc6-compat

# Habilitar pnpm via corepack
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

# Copiar definiciones de dependencias y schema de Prisma
COPY package.json pnpm-lock.yaml ./
COPY prisma ./prisma/

# Instalar dependencias
RUN pnpm install --frozen-lockfile

# Generar cliente de Prisma
RUN pnpm exec prisma generate

# Copiar código fuente y configuración de TypeScript
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts

# Compilar TypeScript a dist/
RUN pnpm run build

# ── Etapa 2: Runtime ───────────────────────────────────────────────────
FROM node:20-alpine AS runner

WORKDIR /app

RUN apk add --no-cache openssl libc6-compat

# Habilitar pnpm via corepack
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

ENV NODE_ENV=production
ENV PORT=3001

# Copiar solo lo necesario para ejecución
COPY --from=builder /app/package.json ./
COPY --from=builder /app/pnpm-lock.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/dist ./dist

EXPOSE 3001

# Sincroniza el schema de la BD y levanta el servidor Express
CMD ["sh", "-c", "pnpm exec prisma db push && pnpm run db:migrate-camera-zones && pnpm run db:migrate-permisos && pnpm run start"]
