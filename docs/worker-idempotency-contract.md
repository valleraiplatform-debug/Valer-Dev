# Contrato técnico — Worker de geração (Etapa 3, ESPECIFICAÇÃO)

> Estado: **especificação aprovada para implementação futura — NÃO implementado.**
> Este documento define o contrato de idempotência e recuperação que a Etapa 3
> deve implementar. Foi produzido na emenda pós-auditoria do Transactional
> Outbox (correção F1), cobre o achado F2 (reprocessamento potencial quando um
> job é removido durante a janela de crash) e foi endurecido na revisão
> READ-ONLY de fecho da Etapa 2: aquisição atómica da lease, fencing token,
> timing dos snapshots, mecanismo do reaper, política do fornecedor externo,
> delimitação da preservação do histórico e registo de anomalias.

## 0. Princípios

1. A base de dados (PostgreSQL) é a única fonte de verdade; Redis/BullMQ é
   apenas mecanismo de entrega.
2. Toda a exclusão mútua é feita por **updates condicionais atómicos**
   (`updateMany` com predicado de estado) — nunca por read-modify-write.
3. Tentativas (`ClipAttempt`) e snapshots (`ClipAttemptReference`) são
   histórico imutável **nos fluxos operacionais**: o worker e a API nunca os
   apagam nem duplicam. A eliminação física da hierarquia
   (Project → Story → Scene → Clip → tentativas, por cascade) é um assunto
   administrativo **separado**, sem endpoints na API (cenário tratado em §1).
4. Nenhum estado de sucesso é afirmado sem evidência real (asset ou erro
   concretos do provider).
5. Conflitos de concorrência, takeovers, expirações de lease, reentregas e
   resultados externos inconclusivos são **sempre registados em logs
   estruturados** (ver §11).

## 1. Identificação da tentativa

- Cada job BullMQ tem `jobId = clipId|attempt` (`clipGenerationJobId`).
- O worker resolve a tentativa **por `ClipAttempt.bullmqJobId`** (unique).
- Nenhuma execução pode existir sem linha de tentativa correspondente nos
  fluxos operacionais. Se tal acontecer (ex.: eliminação administrativa da
  hierarquia), o worker faz **ack** e regista **anomalia em log estruturado**
  (§11) — nunca tenta recriar histórico.

## 2. Tentativa concluída nunca volta a executar

Ao receber um job (mesmo redeliver):

```
attempt = prisma.clipAttempt.findUnique({ where: { bullmqJobId: job.id } })
if (attempt == null)  → ack + ANOMALIA em log estruturado (§11)
if (attempt.status != null || attempt.finishedAt != null)
                      → tentativa JÁ CONCLUÍDA → ack imediato, sem executar
```

Cobre: redeliveries por stall, re-publicações após remoção do job (F2) e
jobs repetidos depois de concluídos.

## 3. Transição QUEUED → GENERATING atómica e condicional

```
res = prisma.clip.updateMany({
  where: { id: clipId, status: 'QUEUED' },
  data: { status: 'GENERATING' },
})
if (res.count === 0) → outro worker assumiu, ou estado mudou → ack sem executar
```

Nunca usar read-modify-write para transitar estados. **Todas** as escritas que
alterem estado da tentativa ou do Clip transportam o fencing da lease (§6.2).

## 4. Exclusão mútua entre workers

- O ponto de exclusão é a transição condicional de (3): **só o worker que a
  aplicar executa a geração dessa tentativa**.
- O locking interno da BullMQ (stalled handling) é complementar; a base de
  dados é a autoridade final.

## 5. Clip nunca preso permanentemente em GENERATING

Duas linhas de recuperação:

1. **BullMQ stalled-job**: worker morto a meio → job é redelivered
   automaticamente (o job continua a existir); o worker que o retomar segue
   o fluxo de recuperação (§7). Configurar `maxStalledCount` da BullMQ para
   limitar redeliveries sucessivas do mesmo job (proteção contra loops).
2. **Lease expirada + job ausente** (janela F2): ver §5.1 (reaper).

### 5.1 Reaper (recuperação de execuções perdidas)

- **O reaper NÃO diagnostica** se o worker está morto ou apenas lento —
  deteção de falhas por timeout é heurística e o contrato **não depende**
  desse diagnóstico: **a segurança depende da lease e do fencing** (§6), que
  tornam inofensiva qualquer decisão errada do reaper (um worker lento que
  perca a lease aborta e as suas escritas são descartadas).
- Deteção: clips em `GENERATING` com lease expirada (`expiresAt < now()`) e
  **sem job na fila** (janela F2 — crash após commit, job removido).
- Ação: **republicar diretamente o MESMO jobId** na fila
  (`queue.add(..., { jobId })`). **Não reutilizar `publishOutboxEvent`**:
  para eventos já `PUBLISHED` ele devolve `ALREADY` (condição
  `status = 'PENDING'`) e não republica. A reentrega é inofensiva pelo
  contrato de idempotência (§2/§10).
- Alternativa quando esgotado: marcar a tentativa/clip como `FAILED` com
  erro explícito "execução perdida" (nunca sucesso sem evidência).
- Dimensionamento: TTL da lease ≫ maior passo de execução, com renovação
  (heartbeat) ativa **durante chamadas longas ao fornecedor** — um worker
  lento que perca a lease aborta (§6.3); o eventual re-envio ao fornecedor
  é regido pela política do §C.

## 6. Lease de execução (proposta — migração própria na Etapa 3)

Tabela proposta (nova, via Prisma Migrate):

```prisma
model ClipAttemptLease {
  attemptId  String   @id
  attempt    ClipAttempt @relation(fields: [attemptId], references: [id], onDelete: Cascade)
  ownerId    String              // host:pid:uuid do worker
  leaseToken Int                 // FENCING: monotónico, incrementado a cada aquisição
  acquiredAt DateTime @default(now())
  renewedAt  DateTime
  expiresAt  DateTime
}
```

### 6.1 Aquisição ATÓMICA

1. **INSERT** com `attemptId` como chave primária — a constraint de unicidade
   é o árbitro: dois workers a inserir em simultâneo → exatamente um vence
   (o outro recebe conflito de unicidade).
2. Em conflito (lease já existe): **takeover apenas com UPDATE condicional**
   — `UPDATE ... SET ownerId = novo, leaseToken = leaseToken + 1,
   renewedAt/expiresAt = agora+TTL WHERE attemptId = X AND expiresAt < now()`.
   **`count === 0` = aquisição perdida** (a lease está ativa: o proprietário
   é outro worker).
3. Nunca usar upsert nem read-modify-write para aquisição — o incremento do
   `leaseToken` tem de ser atómico dentro do MESMO UPDATE condicional.

### 6.2 Fencing (anti-fantasma)

- O `leaseToken` é **monotónico**: incrementado em cada nova aquisição
  (incluindo takeovers). Cada worker memoriza o token da sua posse.
- **Todas** as escritas que alterem estado da tentativa ou do Clip (fecho da
  tentativa, transições `GENERATED/FAILED`, registo de asset, renovações)
  são condicionadas a `ownerId = eu AND leaseToken = meuToken` — um worker
  antigo cuja lease foi retomada por outro tem token obsoleto e **não
  consegue finalizar** a tentativa nem alterar o Clip; o seu resultado é
  descartado com nota de auditoria (sem alteração de estado).
- **MinIO/S3 e fornecedores externos NÃO são protegidos diretamente pelo
  fencing**: um worker antigo pode completar um upload já iniciado ou ter
  uma chamada ao fornecedor em voo. Consequências tratadas por:
  (a) o registo do asset na DB é condicionado ao fencing → ficheiros órfãos
  no storage são detetados e limpos por GC (a definir na operação, Etapa 4+);
  (b) a chamada ao fornecedor em voo segue o fluxo inconclusivo do §C.

### 6.3 Renovação e validade

- Validade: TTL (ex.: 60 s) superior ao maior passo de execução; renovação
  heartbeat (ex.: TTL/3) com update condicional
  `where { attemptId, ownerId: eu, leaseToken: meuToken,
  expiresAt: { gt: now } }` — **renovação falhada = lease perdida →
  abortar imediatamente** o trabalho em curso (a chamada ao fornecedor já
  enviada segue o fluxo inconclusivo do §C).
- Recuperação: lease expirada → qualquer worker pode retomar **a MESMA
  tentativa** (nunca cria tentativa nova).
- **LIMITAÇÃO EXPLÍCITA:** o lease garante exclusão mútua no NOSSO sistema.
  **NÃO garante exactly-once no fornecedor externo** (ver §C).

## 7. Retry automático = mesma tentativa

Redelivery, stall e lease-takeover continuam **a MESMA `ClipAttempt`**
(encontrada por `bullmqJobId`). Nunca criar tentativa nova para retry
automático do mesmo job.

## 8. Snapshots de referências

- Os snapshots são **append-only** e criados **antes de qualquer chamada ao
  fornecedor** — primeiro passo da execução, imediatamente após a aquisição
  da lease.
- Retries, stalls e takeovers **reutilizam os mesmos snapshots**; nunca
  substituem nem recriam as referências de uma tentativa **já iniciada**.
- Só uma NOVA tentativa (nova geração pedida pelo utilizador) produz novo
  snapshot.
- **Crash antes do primeiro snapshot** (janela rara: tentativa aberta sem
  referências): o takeover regista o snapshot nessa altura, com a nota
  explícita de que o conjunto pode diferir do que teria sido usado na
  execução original — documentado, nunca inventado. A alternativa mais forte
  (resolução + snapshot dentro da transação do `queueClipForGeneration`)
  fica como opção de desenho a decidir na implementação da Etapa 3.

## 9. Nova geração do utilizador = nova tentativa

`POST /clips/:id/generate` → `queueClipForGeneration` → nova `ClipAttempt`
(trigger `USER`) + novo evento outbox. Inalterado por este contrato.

## 10. Job repetido pós-conclusão

`attempt.status != null` → reconhecido e descartado (ack). Sem nova geração,
sem nova tentativa, sem alteração de histórico.

## 11. Registo de anomalias (logs estruturados)

A implementação da Etapa 3 deve usar **logs estruturados** (JSON com campos
estáveis) para, no mínimo:

- conflitos de aquisição de lease (INSERT em conflito / UPDATE condicional
  com `count === 0`);
- takeovers (quem assumiu, de que owner, com que token);
- expirações de lease e falhas de renovação;
- reentregas/redeliveries processadas e tentativas já concluídas recebidas
  de novo (§2/§10);
- tentativa inexistente para um job entregue (§1);
- **resultados externos inconclusivos** (§C).

Cada entrada identifica `clipId`, `attempt`, `bullmqJobId`, `leaseToken` e
`ownerId` — permitindo auditar quem fez o quê, e quando.

## Fluxo de recuperação (resumo)

```
crash do worker
  → lease expira (TTL) e/ou BullMQ redeliver o job
  → worker retoma: procura tentativa por jobId
  → tentativa aberta + sem lease ativa → adquire lease (INSERT/UPDATE
    condicional, novo leaseToken)
  → snapshots já existem (append-only) → continua/reexecuta com provider
  → finaliza CONDICIONALMENTE ao lease (ownerId + leaseToken — anti-fantasma)
```

---

## §C. Contrato com o fornecedor externo (Google Flow e outros)

### Idempotência interna vs externa

- **Interna** (PostgreSQL + outbox + BullMQ + worker): garante que cada
  `ClipAttempt` executa no máximo uma vez a nível lógico, e que retries
  reutilizam a mesma tentativa.
- **Externa:** o fornecedor de geração de vídeo é um sistema à parte. **O
  lease NÃO garante exactly-once no fornecedor.** A confirmação de execução
  única no fornecedor depende das capacidades dele (ver abaixo).

### Política obrigatória por omissão

- **Sem evidência do resultado, NÃO reenviar.** O reenvio automático só é
  permitido quando o fornecedor oferecer **chave de idempotência** e a MESMA
  chave puder ser reutilizada com segurança (pedidos repetidos devolvem o
  mesmo resultado, sem novo custo).
- Qualquer exceção a esta política exige decisão registada na integração do
  fornecedor (Etapa 4+), nunca escolha ad hoc do worker.

### Cenário: fornecedor aceita o pedido e o worker perde a resposta

Estado resultante: tentativa aberta (`status null`), clip `GENERATING`,
resultado **desconhecido** no fornecedor (pode ter custado dinheiro e o asset
pode existir lá). Regras:

- **PROIBIDO** marcar `GENERATED` sem asset real (falso sucesso).
- **PROIBIDO** marcar `FAILED` definitivo sem evidência (pode ter havido
  geração paga bem-sucedida do nosso lado lógico).
- **Estado inconclusivo** (quando não há API de consulta nem chave de
  idempotência): a tentativa mantém-se **aberta** e o clip em `GENERATING`,
  sinalizado em **log estruturado** (§11) para reconciliação
  **manual/operacional** — o sistema não resolve sozinho, não reenvia e não
  inventa estado.

### Mitigações (por capacidade do fornecedor)

1. **Chave de idempotência do fornecedor**: se suportada, enviar SEMPRE a
   nossa (`clipId|attempt`) — e só neste caso o reenvio automático é
   permitido (pedidos repetidos devolvem o mesmo resultado).
2. **Registo de intenção**: persistir o pedido (chave, parâmetros, timestamp)
   ANTES de chamar o fornecedor; reconciliar por **consulta** (endpoint de
   estado / listagem por chave) em vez de re-enviar às cegas.
3. **Sem chave nem consulta**: estado inconclusivo (ver acima) — reenvio
   automático **proibido**; a resolução é manual/operacional.

### Reconciliação sem falsos estados

- Resultados incertos mantêm a tentativa **aberta** (clip `GENERATING`) até
  resolução por consulta do fornecedor ou intervenção humana.
- A conciliação que encontrar um asset real no fornecedor regista-o como
  asset real (`assetKey` verdadeiro) e **só então** `GENERATED`.
- Nenhuma parte do sistema interpreta timeout/perda de resposta como sucesso
  ou como falha definitiva sem evidência.
