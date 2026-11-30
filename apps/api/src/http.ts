import type { IncomingMessage, ServerResponse } from 'node:http';

/** Erro com estado HTTP conhecido — mapeado diretamente na resposta. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Resultado explícito de um handler (status + corpo). */
export interface ApiResult {
  status: number;
  body: unknown;
}

/** Atalho para respostas com corpo. */
export function result(status: number, body: unknown): ApiResult {
  return { status, body };
}

/** Atalho para 204 sem corpo. */
export function noContent(): ApiResult {
  return { status: 204, body: undefined };
}

export interface RequestContext {
  params: Record<string, string>;
  body: unknown;
}

type Handler = (ctx: RequestContext) => Promise<ApiResult> | ApiResult;

interface RouteDef {
  method: string;
  segments: string[];
  handler: Handler;
}

/**
 * Mini-router interno para node:http — sem dependências externas.
 * Padrões de path com parâmetros: "/clips/:id".
 */
export class Router {
  private routes: RouteDef[] = [];

  add(method: string, pattern: string, handler: Handler): void {
    this.routes.push({
      method,
      segments: pattern.split('/').filter(Boolean),
      handler,
    });
  }

  private match(
    method: string,
    path: string[],
  ): { handler: Handler; params: Record<string, string> } | null {
    for (const route of this.routes) {
      if (route.method !== method || route.segments.length !== path.length) {
        continue;
      }
      const params: Record<string, string> = {};
      let matched = true;
      for (let i = 0; i < route.segments.length; i++) {
        const seg = route.segments[i];
        if (seg.startsWith(':')) {
          params[seg.slice(1)] = decodeURIComponent(path[i]);
        } else if (seg !== path[i]) {
          matched = false;
          break;
        }
      }
      if (matched) return { handler: route.handler, params };
    }
    return null;
  }

  /** Processa um pedido HTTP: corresponde a rota, executa e responde. */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname.split('/').filter(Boolean);
    try {
      const route = this.match(req.method ?? 'GET', path);
      if (!route) throw new HttpError(404, 'recurso não encontrado');
      const body = await readBody(req);
      const out = await route.handler({ params: route.params, body });
      write(res, out.status, out.body);
    } catch (e) {
      const status = statusForError(e);
      const message = e instanceof Error ? e.message : String(e);
      if (status >= 500) {
        console.error(`[api] erro interno: ${message}`);
      }
      write(res, status, { error: message });
    }
  }
}

/** Mapeia erros (domínio/Prisma) para estados HTTP. */
function statusForError(e: unknown): number {
  if (e instanceof HttpError) return e.status;
  const code = (e as { code?: string } | null)?.code;
  if (code === 'P2002' || code === 'P2003') return 409; // unique / FK
  const message = e instanceof Error ? e.message : String(e);
  if (/não existe/i.test(message)) return 404;
  if (/inválida|recusada|não pode/i.test(message)) return 409;
  return 500;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'corpo JSON inválido');
  }
}

function write(res: ServerResponse, status: number, body: unknown): void {
  if (status === 204 || body === undefined) {
    res.writeHead(status);
    res.end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

// ---------- validação de campos do corpo ----------

export function requireString(body: unknown, field: string): string {
  const value = (body as Record<string, unknown> | null)?.[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, `campo obrigatório ausente ou inválido: "${field}"`);
  }
  return value;
}

export function optionalString(body: unknown, field: string): string | undefined {
  const value = (body as Record<string, unknown> | null)?.[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new HttpError(400, `campo inválido: "${field}" (esperado string)`);
  }
  return value;
}

export function optionalNumber(body: unknown, field: string): number | undefined {
  const value = (body as Record<string, unknown> | null)?.[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HttpError(400, `campo inválido: "${field}" (esperado número)`);
  }
  return value;
}
