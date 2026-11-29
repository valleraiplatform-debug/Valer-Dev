import { PrismaClient } from '@prisma/client';

/** Cliente Prisma partilhado (singleton por processo). */
export const prisma = new PrismaClient();
