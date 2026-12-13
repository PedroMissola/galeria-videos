# Galeria de Vídeos FUNDOS (Google Drive & Playout Live/NDI)

Gerenciador de catálogo de vídeos e estúdio de playout para OBS/NDI conectado ao **Google Drive API v3**, com indexação local em **SQLite + FTS5**, classificação automática de resoluções, proporções e tags, streaming HTML5 com suporte a HTTP Range e canais ao vivo protegidos por chave HMAC revogável.

---

## ✨ Principais Funcionalidades

- **Navegação e Filtros Avançados**: Filtragem por resolução e proporção (`4K`, `1440p`, `1080p`, `720p`, `Ultrawide`, `Super Ultrawide`, `Triple Ultrawide`, `Vertical 9:16`, `1:1`, `4:3`), pastas do Drive, tags extraídas, favoritos e ordenação flexível.
- **Busca Full-Text e Autocomplete**: Pesquisa instantânea no servidor com **SQLite FTS5** (`/api/search` e `/api/videos/autocomplete`) ordenada por relevância.
- **Streaming e Cache de Mídia**: Reprodução via streaming HTML5 `<video>` com suporte a HTTP Range (`206`), download direto e cache de thumbnails em disco (`data/thumbnails/`).
- **Indexação Assíncrona do Google Drive**: Varredura em segundo plano com acompanhamento de progresso em tempo real e cancelamento (`/api/scan`).
- **Pipeline de Classificação Automática**: Extração de nome principal, formato/resolução, tags e agrupamento de categorias, com agendador noturno automático e execução manual via API ou CLI (`npm run pipeline`).
- **Estúdio Live / Playout OBS & NDI**: Montagem de playlist persistente, exportação em `.m3u8` e URL pública dedicada (`/live/:channel?k=...`) assinada por chave HMAC revogável para uso em Browser Source do OBS.
- **Análise do Catálogo**: Detecção de duplicados (`/api/duplicates`), linha do tempo de uploads (`/api/timeline`), vídeos similares (`/api/videos/:id/similar`) e estatísticas agregadas (`/api/stats`).

---

## 🚀 Stack Tecnológica

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide React, Motion.
- **Backend**: Node.js (22+), Express 4, TypeScript (`ES2022` / `NodeNext`).
- **Autenticação**: Better Auth (`better-auth`) com login Google OAuth 2.0, cookies `HttpOnly` e gerenciamento/renovação de tokens no servidor.
- **Banco de Dados**: SQLite embutido via `better-sqlite3` em modo WAL + **SQLite FTS5**.
- **Hospedagem Alvo**: Squarecloud (Node.js, 768 MB RAM, porta `80` em produção, filesystem persistente).

---

## 📁 Estrutura do Projeto

```text
galeria-videos/
├── frontend/                  # Aplicação React + Vite + Tailwind (apenas .ts/.tsx)
│   ├── components/
│   │   ├── gallery/           # Cards, filtros, busca, paginação, pastas e player
│   │   ├── layout/            # Header e Sidebar
│   │   └── studio/            # LiveStudio e painel de configurações NDI/OBS
│   ├── hooks/                 # Hooks customizados (auth, catálogo, favoritos, scan, NDI)
│   ├── pages/                 # Páginas (LoginView, LiveView)
│   ├── services/              # Clientes HTTP, auth, formatação e configs
│   ├── styles/                # CSS global (Tailwind)
│   ├── types/                 # Tipos TypeScript do frontend
│   ├── App.tsx
│   ├── main.tsx
│   └── index.html
├── backend/                   # Servidor Express + SQLite + Better Auth (apenas .ts)
│   ├── auth/                  # Configuração Better Auth e reconciliação de usuário
│   ├── config/                # Resolução centralizada de caminhos (paths.ts)
│   ├── database/              # Conexão SQLite, migrações (db.ts) e mappers
│   ├── middlewares/           # Rate limiting, CORS, CSRF e security headers
│   ├── routes/                # Rotas da API REST
│   ├── services/              # Serviços de Drive, catálogo, mídia e pipeline
│   ├── types/                 # Tipos TypeScript do backend
│   ├── utils/                 # Logger estruturado
│   ├── app.ts                 # Instância Express e registro de rotas/middlewares
│   ├── index.ts               # Bootstrap HTTP, scheduler e graceful shutdown
│   └── tsconfig.json
├── data/                      # Banco SQLite (gallery.db*) e cache de thumbnails (ignorado no Git)
├── docs/                      # Documentação técnica, auditoria, decisões e arquivos legados
├── scripts/                   # Scripts utilitários CLI
├── tests/                     # Testes do pipeline
└── dist/                      # Saída compilada (dist/frontend e dist/backend)
```

---

## 📜 Scripts Disponíveis

| Script | Descrição |
|---|---|
| `npm run dev` | Inicia frontend (Vite na porta `3000`) e backend (`tsx watch` na porta `8080`) em paralelo |
| `npm run dev:frontend` | Inicia apenas o servidor de desenvolvimento Vite |
| `npm run dev:backend` | Inicia apenas o backend em modo watch |
| `npm run build` | Compila frontend (`dist/frontend`) e backend (`dist/backend`) |
| `npm run build:frontend` | Compila apenas o frontend com Vite |
| `npm run build:backend` | Compila apenas o backend com `tsc -p backend/tsconfig.json` |
| `npm start` | Inicia o servidor compilado em produção (`node dist/backend/index.js`) |
| `npm run clean` | Remove a pasta `dist/` |
| `npm run lint` | Executa checagem de tipos (`tsc --noEmit`) no frontend e no backend |
| `npm run pipeline` | Executa o pipeline de classificação manualmente via CLI |
| `npm run test:pipeline` | Executa o teste de importação e classificação do pipeline |

---

## 🛠️ Como Rodar em Desenvolvimento

### Pré-requisitos
- Node.js 22+ instalado
- Conta no Google Cloud Console com **Google Drive API** habilitada e credenciais OAuth 2.0 Web configuradas (consulte [`docs/MIGRATION.md`](docs/MIGRATION.md))

### Passos

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Configure as variáveis de ambiente a partir do template:
   ```bash
   cp .env.example .env
   ```
   Preencha no `.env`:
   - `APP_URL` e `BETTER_AUTH_URL` (em dev: `http://localhost:3000`)
   - `BETTER_AUTH_SECRET` (chave aleatória com pelo menos 32 caracteres)
   - `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`
   - `DATA_DIR` (padrão: `./data`)

3. Inicie os servidores em paralelo:
   ```bash
   npm run dev
   ```

4. Acesse a aplicação em:
   ```text
   http://localhost:3000
   ```

---

## 📦 Como Compilar e Executar em Produção

1. Compile o frontend e o backend:
   ```bash
   npm run build
   ```

2. Inicie o servidor Express:
   ```bash
   npm start
   ```

3. Verifique a saúde do serviço:
   - Health check raso: `GET http://localhost:8080/api/health`
   - Health check profundo (SQLite + conectividade Drive): `GET http://localhost:8080/api/health/deep`

---

## ☁️ Deploy na Squarecloud

O repositório inclui o manifesto [`squarecloud.app`](squarecloud.app):

```ini
MAIN=dist/backend/index.js
MEMORY=768
VERSION=recommended
START=npm run build && node dist/backend/index.js
DISPLAY_NAME=Galeria de Vídeos FUNDOS
SUBDOMAIN=galeria-fundos
```

### Variáveis de Ambiente no Painel da Squarecloud
- `PORT=80`
- `NODE_ENV=production`
- `DATA_DIR=./data`
- `APP_URL=https://seu-subdominio.squareweb.app`
- `BETTER_AUTH_URL=https://seu-subdominio.squareweb.app`
- `BETTER_AUTH_SECRET=sua-chave-secreta-aleatoria-32-chars`
- `GOOGLE_CLIENT_ID=seu-google-client-id.apps.googleusercontent.com`
- `GOOGLE_CLIENT_SECRET=seu-google-client-secret`

---

## 📡 Rotas da API

### Autenticação & Saúde
| Método | Rota | Descrição |
|---|---|---|
| `*` | `/api/auth/*` | Endpoints de autenticação OAuth / sessão via Better Auth |
| `GET` | `/api/health` | Status rápido do servidor HTTP |
| `GET` | `/api/health/deep` | Saúde do SQLite, tamanho do banco/WAL e latência com a API do Google |

### Google Drive & Varredura
| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/drive/status` | Verifica se o Google Drive está conectado para o usuário |
| `POST` | `/api/drive/disconnect` | Desconecta a integração do Google Drive |
| `GET` | `/api/drive/folders` | Lista pastas disponíveis no Google Drive |
| `POST` | `/api/scan` | Inicia varredura assíncrona dos vídeos do Drive |
| `GET` | `/api/scan/status` | Consulta progresso e estado do job de varredura |
| `POST` | `/api/scan/cancel` | Cancela o job de varredura em andamento |

### Catálogo, Busca & Análises
| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/videos` | Lista vídeos paginados com filtros e facetas |
| `GET` | `/api/videos/autocomplete` | Sugestões de busca para autocomplete |
| `GET` | `/api/videos/:id/similar` | Lista vídeos similares por pasta, resolução e tags |
| `GET` | `/api/search` | Busca full-text server-side via SQLite FTS5 |
| `GET` | `/api/stats` | Estatísticas agregadas (totais, bytes e resoluções) |
| `GET` | `/api/duplicates` | Detecta possíveis vídeos duplicados |
| `GET` | `/api/timeline` | Atividade de uploads agrupada por período |

### Mídia
| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/media/:id/stream` | Streaming de vídeo com suporte a HTTP Range (`206`) |
| `GET` | `/api/media/:id/download` | Download direto do vídeo via proxy autenticado |
| `GET` | `/api/media/:id/thumbnail` | Entrega thumbnail com cache em disco |

### Favoritos, Preferências & Playlist
| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/favorites` | Lista IDs de vídeos favoritados |
| `PUT` | `/api/favorites` | Atualiza a lista de favoritos |
| `POST` | `/api/favorites/import` | Importa favoritos em lote |
| `GET` | `/api/preferences` | Carrega preferências de visualização do usuário |
| `PUT` | `/api/preferences` | Salva preferências de visualização |
| `GET` | `/api/playlist` | Carrega a playlist do estúdio NDI |
| `PUT` | `/api/playlist` | Atualiza a playlist do estúdio NDI |
| `POST` | `/api/playlist/export` | Exporta a playlist em formato `.m3u8` |

### Playout Live / OBS
| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/live/channel` | Obtém informações e chave HMAC do canal Live do usuário |
| `POST` | `/api/live/channel` | Cria ou atualiza configuração do canal Live |
| `POST` | `/api/live/:channel/revoke` | Revoga a chave atual e gera uma nova chave de acesso |
| `POST` | `/api/live/:channel/state` | Atualiza o estado de reprodução ao vivo do canal |
| `GET` | `/api/live/:channel` | Endpoint público (autenticado por chave `?k=...`) do estado do canal |
| `GET` | `/api/live/:channel/media` | Stream público do vídeo ativo no canal (autenticado por chave `?k=...`) |

### Pipeline de Classificação
| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/pipeline/metadata` | Consulta metadados processados do pipeline |
| `POST` | `/api/pipeline/process` | Executa classificação do catálogo do usuário |
| `GET` | `/api/pipeline/summary` | Resumo de categorias, formatos e agrupamentos |
| `POST` | `/api/pipeline/analyze` | Analisa nomes de arquivos com o classificador |
| `GET` | `/api/pipeline/scheduler` | Status do agendador automático do pipeline |
| `POST` | `/api/pipeline/scheduler/run-now` | Dispara imediatamente o aprimoramento do corpus |

---

## 🔒 Segurança e Confiabilidade

- **Sessão e OAuth no Servidor**: Autenticação via Better Auth com cookies `HttpOnly` e tokens Google mantidos exclusivamente no servidor.
- **Proteção HTTP**: Headers de segurança, CORS restrito às origens configuradas e validação CSRF por `Origin`/`Referer` em requisições mutáveis de `/api`.
- **Rate Limiting**: Limitação em memória para rotas de autenticação, rotas autenticadas de usuário e endpoints públicos de playout.
- **Chaves Revogáveis no Live**: Canais `/live/:channel` exigem chave HMAC válida e podem ser revogados a qualquer momento.
- **Graceful Shutdown**: Interceptação de `SIGTERM` e `SIGINT`, encerrando o agendador, aguardando conexões e fechando o SQLite (`db.close()`) com segurança.

---

## 📚 Documentação Complementar

- [Documentação Técnica](docs/DOCUMENTACAO_TECNICA.md)
- [Guia de Migração OAuth](docs/MIGRATION.md)
- [Decisões de Arquitetura](docs/DECISIONS.md)
- [Auditoria Técnica](docs/AUDIT.md)
- [Guia de Contribuição](CONTRIBUTING.md)
- [Política de Segurança](SECURITY.md)
- [Licença MIT](LICENSE)
