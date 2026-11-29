import { prisma } from './client.js';

/** Cria um projeto (topo da hierarquia de produção). */
export function createProject(input: { name: string; description?: string }) {
  return prisma.project.create({
    data: {
      name: input.name,
      ...(input.description !== undefined ? { description: input.description } : {}),
    },
  });
}

/** Projeto por id, com as suas histórias pela ordem de produção. */
export function getProject(id: string) {
  return prisma.project.findUnique({
    where: { id },
    include: { stories: { orderBy: { index: 'asc' } } },
  });
}

/** Lista projetos com as respetivas histórias. */
export function listProjects() {
  return prisma.project.findMany({
    orderBy: { createdAt: 'asc' },
    include: { stories: { orderBy: { index: 'asc' } } },
  });
}
