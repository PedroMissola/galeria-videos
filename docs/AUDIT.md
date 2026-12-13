# Relatório de Auditoria — Galeria de Vídeos FUNDOS
**Data:** 12 de Outubro de 2026  
**Auditor:** Engenheiro Full-Stack Sênior

---

## 1. Visão Geral do Estado Atual

O projeto foi inspecionado detalhadamente. Foram encontrados múltiplos bloqueadores críticos de sintaxe e dependência (como `package.json` com JSONs concatenados, `vite.config.ts` com código fora de escopo, e `App.tsx` com funções duplicadas/aninhadas e referências a arquivos inexistentes), além de dependência profunda do Firebase (`firebase` no cliente e `firebase-admin` no servidor) que deve ser completamente extirpada em favor do Google Identity Services (GIS) e Google Drive API v3.

---

## 2. P0 — Bloqueadores (Impedem compilação, execução ou quebram segurança)

- [ ] `package.json:37-38` — **Sintaxe JSON inválida**: arquivo contém dois blocos JSON independentes concatenados (`{...}\n{...}`). O npm/node falha imediatamente em qualquer comando (`npm install`, `npm run`).  
  *Sugestão:* Unificar os blocos, remover `firebase`, `firebase-admin`, `@google/genai`, fixar `better-sqlite3@^13.0.3`, adicionar scripts e devDependencies corretas.
- [ ] `vite.config.ts:23-29` — **Sintaxe TypeScript/JS inválida**: bloco `server: { ... }` duplicado e solto fora da chamada `defineConfig`.  
  *Sugestão:* Mover configuração de proxy `/api -> http://localhost:8080` para dentro do objeto `server` em `defineConfig`.
- [ ] `src/App.tsx:60-79` — **Sintaxe TypeScript/JS inválida**: declaração `export default function App()` duplicada aninhada dentro da função `App()`, com fechamento prematuro na linha 79.  
  *Sugestão:* Reescrever `App.tsx` para usar os hooks modernos (`useAuth`, `useVideosCache`, `useFavorites`, `useNdiPlaylist`), eliminando código quebrado e legado.
- [ ] `src/App.tsx:16-26, 133-136` — **Módulo inexistente**: `App.tsx` importa e consome `./services/cache` (`saveVideosCache`, `loadVideosCache`, `saveFavoritesCache`, etc.), mas o arquivo `src/services/cache.ts` não existe no repositório.  
  *Sugestão:* Eliminar todas as referências ao cache legado em `App.tsx` e consumir a persistência centralizada via `src/services/api.ts` e backend SQLite.
- [ ] `src/services/auth.ts:1-13, 56-74` — **Dependência de Firebase Auth no frontend**: importa `firebase/app`, `firebase/auth`, inicializa app Firebase e usa `signInWithPopup`, `GoogleAuthProvider`.  
  *Sugestão:* Reescrever `src/services/auth.ts` do zero utilizando Google Identity Services (GIS) puro (`google.accounts.oauth2.initTokenClient`), carregando dinamicamente `https://accounts.google.com/gsi/client`.
- [ ] `server/auth.ts:1-11, 28` — **Dependência de Firebase Admin no backend**: importa `firebase-admin/app` e `firebase-admin/auth`, inicializa com project ID e usa `verifyIdToken`.  
  *Sugestão:* Substituir por middleware puro `requireAuth` que valida o Google Access Token chamando `https://www.googleapis.com/oauth2/v3/tokeninfo`, validando `aud === GOOGLE_CLIENT_ID`, com cache em memória de 5 minutos.
- [ ] `server/db.ts:15-101` — **Modelo de chaves e Foreign Keys usando Firebase `uid`**: a tabela `users` e todas as FKs (`root_folders`, `subfolders`, `videos`, `favorites`, `preferences`, `ndi_playlist`) referenciam `uid`.  
  *Sugestão:* Migrar a chave primária de `users` para `sub TEXT PRIMARY KEY` e atualizar todas as foreign keys para `REFERENCES users(sub) ON DELETE CASCADE`.
- [ ] `server/index.ts:7` vs `server/routes/favorite.ts` — **Import com nome incompatível**: `server/index.ts` importa `./routes/favorites` (plural), mas o arquivo em disco se chama `favorite.ts` (singular).  
  *Sugestão:* Renomear `favorite.ts` para `favorites.ts` e garantir consistência com o router.
- [ ] `server/tsconfig.json` — **Arquivo ausente**: o script de build em `package.json` chama `tsc -p server/tsconfig.json`, mas o arquivo não existe, impedindo a compilação do backend.  
  *Sugestão:* Criar `server/tsconfig.json` configurado com `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"target": "ES2022"`, `"outDir": "."`.
- [ ] `src/services/api.ts:1, 5-13` — **Token incorreto para a API**: chama `getIdToken()` (que obtinha token do Firebase) em vez de injetar o `access_token` do Google no header `Authorization: Bearer <access_token>`.  
  *Sugestão:* Atualizar `src/services/api.ts` para obter o `access_token` diretamente de `src/services/auth.ts`.
- [ ] `src/hooks/useAuth.ts:21` — **Chamada assíncrona tratada como síncrona**: executa `setAccessToken(getAccessToken())`, mas `getAccessToken()` retorna `Promise<string | null>`, atribuindo uma Promise ao estado em vez do token.  
  *Sugestão:* Corrigir `useAuth` para lidar com a resolução correta do token síncrono/assíncrono do GIS.

---

## 3. P1 — Importantes (Arquitetura, Confiabilidade, Performance e Alinhamento)

- [ ] `server/index.ts:28-29` — **Porta e escuta de rede para Squarecloud**: atualmente escuta `process.env.PORT || 8080`. Para a Squarecloud, a porta padrão em produção deve ser `80` e bind em `0.0.0.0`.  
  *Sugestão:* Configurar bind explícito em `0.0.0.0` com `PORT` padrão `80` em produção (ou `8080` em dev).
- [ ] `server/index.ts` — **Ausência de CORS**: requisições do frontend Vite em dev (`http://localhost:3000`) ou em produção sem proxy falharão por falta de headers CORS.  
  *Sugestão:* Configurar middleware CORS permitindo `APP_URL` em produção e `http://localhost:3000` em desenvolvimento.
- [ ] `server/index.ts` — **Ausência de Graceful Shutdown**: container da Squarecloud envia `SIGTERM` e mata processos abruptamente sem fechar conexões ativas ou o SQLite.  
  *Sugestão:* Implementar handlers para `SIGTERM` e `SIGINT`, aguardar encerramento do HTTP server e chamar `db.close()`.
- [ ] `server/db.ts:8-11` — **Configurações de concorrência do SQLite**: WAL mode está ativado, mas faltam pragmas de performance e timeouts para concorrência de escrita (`busy_timeout = 5000`).  
  *Sugestão:* Adicionar `db.pragma('busy_timeout = 5000')`.
- [ ] `src/components/Header.tsx:2, 7, 183-199` — **Campos legados de usuário**: usa tipo `User` do Firebase e acessa `user.photoURL` e `user.displayName`.  
  *Sugestão:* Trocar para interface `AppUser { sub, email, name, picture }` e acessar `user.picture` e `user.name`.
- [ ] `src/hooks/useFavorites.ts:5`, `useNdiPlaylist.ts:7`, `useVideosCache.ts:6` — **Parâmetro `uid` em hooks**: hooks nomeiam o parâmetro de identificação do usuário como `uid`.  
  *Sugestão:* Renomear para `sub` ou `userId` para conformidade estrita com o padrão Google Identity Services.
- [ ] `package.json:47` — **Versão incompatível do `better-sqlite3`**: declarava `^11.6.0`, que não possui binários pré-compilados para Node 24 (ambiente Squarecloud).  
  *Sugestão:* Atualizar obrigatoriamente para `better-sqlite3@^13.0.3`.
- [ ] `server/logger.ts` — **Ausência de logger estruturado**: logs estão sendo emitidos com `console.log` e `console.warn` soltos, dificultando depuração e rastreabilidade nos logs da Squarecloud.  
  *Sugestão:* Criar `server/logger.ts` emitindo JSON estruturado (`level`, `ts`, `msg`, `details`).

---

## 4. P2 — Melhorias e Novas Funcionalidades Requeridas

- [ ] `POST /api/scan` — **Scan de pastas delegado ao backend**: ausente. Hoje a varredura é 100% realizada no cliente via Drive REST API, sobrecarregando o navegador com centenas de requisições.  
  *Sugestão:* Implementar endpoint que recebe `{ rootFolderId }`, executa a busca com concorrência controlada e salva diretamente no SQLite.
- [ ] `GET /api/stats` — **Estatísticas agregadas server-side**: ausente. O Header calcula totais iterando arrays inteiros no cliente.  
  *Sugestão:* Implementar consulta agregada SQL (`COUNT`, `SUM(size_bytes)`, contagens por resolução).
- [ ] `GET /api/search` — **Busca server-side com LIKE / ordenação**: ausente.  
  *Sugestão:* Implementar endpoint com ordenação por relevância textual.
- [ ] `POST /api/download-token` e `GET /api/download/:id` — **Token temporário e streaming de download**: ausente.  
  *Sugestão:* Implementar geração de token assinado e proxy de streaming com `pipeline` do Node.js.
- [ ] `GET /api/duplicates` — **Detector de arquivos duplicados por nome normalizado e duração**: ausente.  
  *Sugestão:* Criar consulta agregada no SQLite para agrupar vídeos duplicados e calcular espaço desperdiçado.
- [ ] `GET /api/health/deep` — **Healthcheck detalhado com status de DB, latency e uptime**: ausente.  
  *Sugestão:* Implementar verificação de integridade do SQLite e latência de rede.
- [ ] `Rate Limiting` — **Limitação de taxa de requisições por `sub`**: ausente.  
  *Sugestão:* Implementar rate limiter em memória com resposta 429 e `Retry-After`.
- [ ] `squarecloud.app` e `.env.example` — **Arquivos de deploy e ambiente**: faltam variáveis e manifesto de deploy atualizados.  
  *Sugestão:* Criar `squarecloud.app` configurado para Node 24 com 0.0.0.0:80 e atualizar `.env.example`.

---

## 5. Dead Code e Recursos Órfãos Identificados

- [ ] `@google/genai` em `package.json` — nenhuma referência de uso em todo o código TypeScript (`src/` ou `server/`). Sobra de template de AI Studio.
- [ ] `src/services/cache.ts` — funções referenciadas em `App.tsx` que deixaram de existir.
- [ ] `server/auth.ts:6-11` — inicialização do Firebase Admin com projeto fixo (`gen-lang-client-0010242883`).
- [ ] `src/services/auth.ts:77-79` — função `getIdToken` exportada que dependia do Firebase.
- [ ] `src/types.ts:68-69` — opções `newest` e `oldest` em `SortOption` são duplicatas de `upload-newest` e `upload-oldest`.

---

## 6. Inconsistências de Tipagem entre Frontend e Backend

1. **Usuário**:
   - Frontend anterior esperava `firebase/auth.User` com campos `uid`, `displayName`, `photoURL`, `email`.
   - Backend novo e GIS utilizam `{ sub: string; email?: string; name?: string; picture?: string; }`.
2. **Vídeo (`DriveVideo`)**:
   - `DriveVideo` possui campos formatados (`sizeFormatted`, `durationFormatted`, `aspectRatio`).
   - SQLite armazena tipos primitivos (`size_bytes` INTEGER, `duration_seconds` REAL, `width` INTEGER, `height` INTEGER).
   - O mapper `server/mappers.ts` lida com a reconstrução desses campos para o frontend, mantendo o contrato estável.
3. **Chaves estrangeiras**:
   - O banco atual referencia `users(uid)`, enquanto o frontend trafega o subject Google `sub`. Ambas as partes devem ser unificadas para `sub`.

---

## 7. Conclusão da Fase 1

O diagnóstico revelou que as causas raízes dos problemas decorrem de uma tentativa prévia e incompleta de transição para o backend, deixando sintaxes quebradas em `package.json`, `vite.config.ts`, `App.tsx` e referências órfãs. A estrutura necessária foi completamente mapeada e está pronta para o plano de decisão técnica (`DECISIONS.md`).
