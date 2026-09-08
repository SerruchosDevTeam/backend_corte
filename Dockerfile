# ── Etapa 1: Dependencias y Build ──────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Dependencias requeridas por el motor de Prisma en Alpine Linux
RUN apk add --no-cache openssl libc6-compat

# Copiar definiciones de dependencias y schema de Prisma
COPY package*.json ./
COPY prisma ./prisma/

# Instalar dependencias
RUN npm ci || npm install

# Generar cliente de Prisma
RUN npx prisma generate

# Copiar código fuente y configuración de TypeScript
COPY tsconfig.json ./
COPY src ./src

# Compilar TypeScript a dist/
RUN npm run build

# ── Etapa 2: Runtime ───────────────────────────────────────────────────
FROM node:20-alpine AS runner

WORKDIR /app

RUN apk add --no-cache openssl libc6-compat

ENV NODE_ENV=production
ENV PORT=3001

# Copiar solo lo necesario para ejecución
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/dist ./dist

EXPOSE 3001

# Sincroniza el schema de la BD y levanta el servidor Express
CMD ["sh", "-c", "npx prisma db push && npm run start"]
