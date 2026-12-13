# Decisões Arquiteturais e Registro de Trade-offs (ADR)

**Projeto:** Galeria de Vídeos FUNDOS  
**Data:** 12 de Outubro de 2026  
**Status:** Aprovado para Implementação  

---

## 1. Contexto e Motivação

O projeto original dependia do SDK cliente do Firebase para autenticação e de 3 camadas locais redundantes (IndexedDB + localStorage + estado em memória) para persistência e cache das pastas do Google Drive. Isso causava:
1. Inchaço de bundle e complexidade desnecessária com o SDK do Firebase.
2. Lentidão no cliente ao realizar varreduras com mais de 500 vídeos diretamente pelo browser.
3. Inconsistência de dados entre sessões, abas e recarregamentos.
4. Limitações para operações avançadas (busca rápida, agregação de estatísticas, detecção de duplicatas e download seguro).

A meta é migrar para autenticação Google pura com **Google Identity Services (GIS)**, adotar um **backend Express + better-sqlite3** em execução no container Node 24 da Squarecloud, delegar operações pesadas ao servidor e manter o contrato da aplicação fluido e seguro.

---

## 2. Decisões Arquiteturais

### 2.1 Banco de Dados: SQLite com `better-sqlite3` direto (Sem ORM)
- **Decisão:** Utilizar `better-sqlite3` diretamente com queries SQL preparadas (`db.prepare(...)`), transações síncronas (`db.transaction(...)`) e modo WAL (`journal_mode = WAL`).
- **Por que NÃO usar ORM (Prisma, Drizzle, TypeORM):**
  - Prisma possui binários pesados de engines C++ que aumentam o consumo de memória do container e tempo de deploy.
  - O schema da aplicação é enxuto (tabelas: `users`, `root_folders`, `subfolders`, `videos`, `favorites`, `preferences`, `ndi_playlist`).
  - `better-sqlite3` é a biblioteca SQLite mais rápida do ecossistema Node.js, com execução síncrona sem overhead de event loop microtask ticks para I/O local.
- **Por que NÃO usar MongoDB, PostgreSQL ou Redis:**
  - O container da Squarecloud fornece um filesystem persistente. Um único arquivo local SQLite (`.data/gallery.db`) simplifica o gerenciamento para zero custos de infraestrutura adicional e zero latência de rede inter-processos.
- **Configuração de Confiabilidade:**
  - `journal_mode = WAL` (leituras simultâneas sem bloquear escritas).
  - `synchronous = NORMAL` (máxima velocidade preservando integridade em crash de container).
  - `foreign_keys = ON` (integridade relacional com `ON DELETE CASCADE`).
  - `busy_timeout = 5000` (evita locks em concorrência).

### 2.2 Autenticação e Autorização Drive: Better Auth (Sessão Cookie + OAuth Criptografado)
- **Decisão:** Utilizar **Better Auth** (`better-auth`) integrado ao mesmo banco `better-sqlite3`, separando a sessão da Galeria (cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção) da autorização OAuth do Google Drive (`accessType: 'offline'`, `encryptOAuthTokens: true`).
- **Preservação de Contas:** As contas legadas da tabela `users(sub)` são pré-vinculadas e reconciliadas automaticamente no boot/login, mantendo `user_id` consistente em todas as tabelas de domínio.
- **Autorização do OBS:** Canais `/live/:channel` utilizam chave HMAC-SHA256 revogável (`?k=...`) sem armazenar tokens OAuth pessoais em `live_channels`.

### 2.3 Catálogo, Busca FTS5, Indexação Incremental e Streaming
- **Decisão:** Indexação assíncrona em background (`scan_jobs` + `drive_sync_state` com `changes.list`), consulta paginada no servidor via **SQLite FTS5** (`videos_fts`) e streaming unificado via `mediaService.ts` com HTTP Range (`206`) e cache de thumbnails em disco.
  - Nenhum `access_token` é gravado no banco de dados SQLite. O token transita unicamente em memória durante a requisição autenticada.

### 2.4 Rede e Deploy na Squarecloud
- **Host e Porta:** Servidor escuta em `0.0.0.0:80` (porta esperada pelo proxy da Squarecloud) ou `PORT` de ambiente se configurado.
- **CORS:** Origem estrita em produção configurada via `APP_URL`. Em desenvolvimento, permite `http://localhost:3000`.
- **Graceful Shutdown:** Interceptação de `SIGTERM` e `SIGINT` fechando o servidor HTTP (com timeout de 10s) e chamando `db.close()` para evitar corrupção de arquivos WAL ou shm órfãos.
- **Logging Estruturado:** `server/logger.ts` emitindo JSON lines (`level`, `ts`, `msg`, `...extra`) para facilitar monitoramento no dashboard da Squarecloud.

---

## 3. Justificativa de Dependências Adicionadas e Removidas

| Pacote | Ação | Versão | Tamanho Bundle / Impacto | Motivo da Escolha e Alternativas |
|---|---|---|---|---|
| `better-sqlite3` | Adicionar | `^13.0.3` | Nativo C++ (~2MB servidor) | Suporte obrigatório a Node 24 na Squarecloud. Alternativas: `sqlite3` (mais lento), Prisma (muito pesado). |
| `concurrently` | Adicionar | `^9.1.0` | Dev tool | Roda Vite e API paralelos em dev. Alternativas: npm-run-all, scripts manuais. |
| `tsx` | Adicionar | `^4.21.0` | Dev tool | Roda backend TypeScript em tempo real com watch sem build intermediário. |
| `@types/better-sqlite3` | Adicionar | `^7.6.11` | Dev types | Tipagem TypeScript completa para queries e statements. |
| `firebase` | Remover | - | -350KB cliente | Desacoplamento total; substituído por script GIS leve de ~20KB carregado sob demanda. |
| `firebase-admin` | Remover | - | -40MB node_modules | Desacoplamento total; validação direta via endpoint `oauth2/v3/tokeninfo`. |
| `@google/genai` | Remover | - | -200KB cliente | Dependência morta e sem uso identificada na auditoria. |

---

## 4. Novas Funcionalidades do Backend e Estratégia de Implementação

1. **`POST /api/scan` [P0]**:
   - Backend recebe `{ rootFolderId }` com o token no header `Authorization`.
   - Executa busca paralela com controle de concorrência (fila interna com até 4 requisições simultâneas ao Google Drive).
   - Grava pastas e vídeos diretamente no SQLite em transação atômica.
2. **`GET /api/stats` [P0]**:
   - Agregação SQL nativa retornando contagem total, espaço em bytes/formatado, tempo total de vídeo e distribuição por resolução (Ultrawide, 4K, 1440p, 1080p, 720p, vertical).
3. **`GET /api/search` [P1]**:
   - Busca textual server-side com SQL `LIKE` sobre `name`, `folder_name`, `folder_path`, `resolution_label`, com ordenação por relevância.
4. **`POST /api/download-token` e `GET /api/download/:id` [P1]**:
   - Geração de token temporário assinado com HMAC-SHA256 (validade de 5 min) vinculado ao `fileId`.
   - Rota de streaming realiza proxy HTTP do arquivo usando `stream.pipeline` do Node.
5. **`GET /api/duplicates` [P1]**:
   - Normalização de títulos SQL (`LOWER`, remoção de extensões e tags de resolução) e agrupamento por duração para identificar cópias redundantes.
6. **`GET /api/health/deep` [P2]**:
   - Diagnóstico completo retornando status do banco SQLite, tamanho do arquivo `.db` e WAL, uptime do servidor e conectividade com APIs externas.
7. **`POST /api/playlist/export` [P2]**:
   - Exportação direta de playlist em formato HLS `.m3u8` com tags `#EXTINF` e download direto via `Content-Disposition`.
8. **`Rate Limiting` [P2]**:
   - Limitação em memória por `sub`: 1 scan por minuto, 100 requisições gerais por minuto, retornando HTTP `429 Too Many Requests` com cabeçalho `Retry-After`.
