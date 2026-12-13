# Documentação Técnica — Galeria de Vídeos (`galeria-de-videos-fundos`)

Este documento descreve a arquitetura consolidada da aplicação **Galeria de Vídeos (FUNDOS)** após a refatoração para **Express + Better Auth + SQLite FTS5**.

---

## 1. Visão Geral e Stack Tecnológica

| Camada | Tecnologias |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons (`src/`) |
| **Backend** | Node.js (ESM), Express 4, TypeScript (`server/`) |
| **Autenticação** | Better Auth (`better-auth`, `better-auth/node`, `better-auth/react`) |
| **Banco de Dados & Busca** | SQLite (`better-sqlite3`, modo WAL) + **SQLite FTS5** |
| **Armazenamento de Mídia** | Google Drive API v3 (comunicada exclusivamente pelo backend) |
| **Reprodução** | HTML5 `<video>` com HTTP Range (`206 Partial Content`) |
| **Hospedagem Alvo** | SquareCloud (768 MB RAM, Node.js, filesystem persistente em `.data/`) |

---

## 2. Arquitetura e Fluxo de Dados

```mermaid
flowchart LR
    Browser["Frontend React (Cookies HttpOnly)"] -->|"/api/auth/*"| BetterAuth["Better Auth (SQLite + AES-256-GCM)"]
    Browser -->|"/api/videos, /api/scan, /api/media/*"| Express["Express API + Rate Limit + CSRF"]
    Express -->|"Consulta FTS5 / Paginação / Facetas"| SQLite[("SQLite (.data/gallery.db)")]
    Express -->|"Drive API v3 (Refresh Token)"| GDrive["Google Drive"]
    OBS["OBS Browser Source (/live/:channel?k=...)"] -->|"Polling + Streaming Range 206"| Express
```

---

## 3. Subsistemas Principais

### 3.1. Autenticação da Galeria e Autorização do Google Drive
* **Arquivos:** `server/auth.ts`, `server/services/driveAuth.ts`, `server/routes/drive.ts`, `server/middleware/security.ts`, `server/middleware/rateLimit.ts`, `src/services/auth.ts`, `src/hooks/useAuth.ts`.
* **Sessão da Galeria:** Gerenciada pelo **Better Auth** com cookies `HttpOnly`, `SameSite=Lax` e `Secure` em produção. As tabelas `user`, `session`, `account` e `verification` são migradas automaticamente na inicialização (`initAuthMigrations`) preservando contas legadas (`users.sub`).
* **Autorização Google Drive (separada da sessão):** Escopo `drive.readonly` e `accessType: 'offline'`. Os tokens OAuth (`accessToken`, `refreshToken`) são criptografados em repouso no SQLite (`encryptOAuthTokens: true`) e renovados automaticamente no backend via `getValidDriveAccessToken(userId)`. Se a autorização do Drive expirar/for revogada, a galeria continua acessível e solicita reconexão (`428 DRIVE_RECONNECT_REQUIRED`) sem encerrar a sessão.
* **Segurança HTTP:** Headers de proteção (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), CORS estrito com `credentials: true`, validação CSRF por `Origin`/`Referer` e rate limiting limitado em memória (`BoundedRateBucket`) aplicado após `requireAuth`.

### 3.2. Motor de Indexação Assíncrona e Incremental
* **Arquivos:** `server/services/driveClient.ts`, `server/services/driveIndexer.ts`, `server/routes/scan.ts`, `server/services/taxonomy.ts`, `src/hooks/useScanJob.ts`.
* **Execução Assíncrona (`POST /api/scan` -> `202 Accepted`):** Jobs em background com fila limitada a 2 execuções simultâneas no processo, progresso persistido em `scan_jobs` e recuperação automática de jobs interrompidos (`recoverInterruptedScanJobs()`).
* **Modo Incremental (`changes.list`):** Quando `drive_sync_state` possui `start_page_token` para a pasta raiz, sincroniza apenas adições, renomeações, movimentações e exclusões em lotes transacionais.
* **Modo Completo (`full`):** Captura `startPageToken` antes da varredura, descobre subpastas em BFS e coleta vídeos com até 3 workers concorrentes, fazendo `UPSERT` em lotes (`seen_scan_id`) e removendo órfãos apenas na conclusão bem-sucedida.
* **Taxonomia Canônica Única:** `classifyVideoSpecs` normaliza `format_key` (`1080P`, `4K`, `1440P`, `720P`, `9:16`, `1:1`, `4:3`, `ULTRAWIDE`, `SUPER_ULTRAWIDE`, `TRIPLE_ULTRAWIDE`), `aspect_ratio_key` e `resolution_key`.

### 3.3. Motor de Mídia (Streaming Range, Download, Thumbnails e OBS Seguro)
* **Arquivos:** `server/services/mediaService.ts`, `server/routes/media.ts`, `server/routes/live.ts`, `src/components/VideoPlayerModal.tsx`, `src/components/VideoCard.tsx`, `src/LiveView.tsx`, `src/components/LiveStudio.tsx`.
* **Streaming HTML5 & Download:** `GET /api/media/:id/stream` e `GET /api/media/:id/download` usam `streamVideoFromDrive`, repassando `Range` (`206 Partial Content`), `Accept-Ranges`, `Content-Range` e `Content-Length`, com cancelamento imediato de upstream no fechamento do socket e sem bufferização em memória.
* **Cache de Thumbnails:** `GET /api/media/:id/thumbnail` mantém cache em disco em `.data/thumbnails/` (máximo de 1.500 arquivos com poda por `mtime`), suporte a `ETag` (`304 Not Modified`) e renovação automática de `thumbnailLink` expirado.
* **OBS / NDI Live:** O canal `/live/:channel?k=<hmac>` utiliza chave derivada por HMAC-SHA256 (`key_version`) revogável a qualquer momento (`POST /api/live/:channel/revoke` ou rotação), sem armazenar tokens OAuth na tabela `live_channels` e autorizando apenas o `video_id` ativo do canal.

### 3.4. Catálogo SQLite FTS5, Busca e Paginação no Servidor
* **Arquivos:** `server/services/catalogService.ts`, `server/routes/videos.ts`, `server/routes/search.ts`, `server/routes/stats.ts`, `server/routes/duplicates.ts`, `src/hooks/useCatalogQuery.ts`.
* **Busca Full-Text:** Tabela virtual `videos_fts` sincronizada via triggers (`videos_ai`, `videos_ad`, `videos_au`) com ranking `bm25`.
* **Paginação e Facetas:** `GET /api/videos` executa filtragem, ordenação, agrupamento paginado (`none`, `theme`, `folder`, `resolution`), `summary` e facetas contextualizadas (`formats`, `folders`, `topTags`) no SQLite. O estado dos filtros é sincronizado na URL via `URLSearchParams`.

### 3.5. Classificador Semântico e Agendador
* **Arquivos:** `server/services/videoClassifier.ts`, `server/services/pipelineScheduler.ts`, `server/routes/pipeline.ts`.
* Classifica `nome_principal`, `tags_extraidas` e `categoria_agrupamento` diretamente em `videos` (disparando atualização automática no `videos_fts`) e em `video_pipeline_metadata`.
