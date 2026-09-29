import { prisma } from '../lib/prisma';

export async function checkHealth() {
  await prisma.$queryRaw`SELECT 1`;
  return { status: 'OK', database: 'Connected' };
}
