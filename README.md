# Valer-Dev
God 

## Arquitetura (Fase 0)

Monorepo com pnpm Workspaces + TypeScript:

```
apps/
  web/        Frontend — Vite 7 (@valer/web)
  api/        API HTTP — Node 24, produtor das filas (@valer/api)
  worker/     Worker de filas — Redis + BullMQ (@valer/worker)
packages/
  core/       Tipos partilhados + ordenação narrativa (@valer/core)
  db/         Prisma 6 + PostgreSQL (@valer/db)
  providers/  Geração e armazenamento MinIO/S3 (@valer/providers)
```

Infra de desenvolvimento: `docker compose up -d` (PostgreSQL, Redis, MinIO).

### Regra de ouro — ordem narrativa

A ordem dos clips depende **apenas** de `(cena.index, clip.narrativePosition)`.
O momento em que a geração termina **nunca** afeta a ordem: um clip gerado mais
tarde nunca aparece antes de um clip anterior. Implementado em
`packages/core/src/order.ts`, `packages/db/src/clips.ts` e `Clip.narrativePosition`.

