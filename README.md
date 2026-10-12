# Galeria de Vídeos FUNDOS (Google Drive & Playout NDI)

Gerenciador de vídeos e estúdio de playout NDI minimalista e de alta performance, conectado diretamente à pasta "FUNDOS" do Google Drive via Google Drive API v3 e autenticação pura via Google Identity Services (GIS).

---

## 🚀 Tecnologias

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide React, Motion.
- **Autenticação**: Google Identity Services (GIS) puro (`google.accounts.oauth2`). Sem SDK do Firebase.
- **Backend**: Express no Node.js 24 (`ESNext` / `NodeNext`), CORS configurado, graceful shutdown.
- **Banco de Dados**: SQLite embutido via `better-sqlite3@^13.0.3` em modo WAL, transações atômicas e migrações automáticas.
- **Playout NDI**: Estúdio de transmissão para OBS/vMix via BroadcastChannel e modo Clean Feed (`?mode=ndi-clean-feed`).
- **Hospedagem Alvo**: Squarecloud (Node 24, porta `0.0.0.0:80`, container com filesystem persistente).

---

## 🛠️ Como Rodar em Desenvolvimento

### Pré-requisitos
- Node.js 22 ou 24 instalado
- Conta no Google Cloud Console com Google Drive API habilitada e ID do Cliente Web criado (consulte o [`MIGRATION.md`](MIGRATION.md))

### Passos

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Configure as variáveis de ambiente:
   ```bash
   cp .env.example .env
   ```
   Edite o `.env` informando seu `GOOGLE_CLIENT_ID` e `VITE_GOOGLE_CLIENT_ID`.

3. Inicie os servidores em paralelo (Frontend na porta 3000 + Backend na porta 8080):
   ```bash
   npm run dev
   ```

4. Acesse a aplicação no seu navegador:
   ```
   http://localhost:3000
   ```

---

## 📦 Como Compilar e Executar em Produção

1. Compile o frontend (Vite) e o backend (TypeScript):
   ```bash
   npm run build
   ```

2. Inicie o servidor Express em modo produção:
   ```bash
   npm start
   ```

3. Verifique a integridade dos serviços:
   - Health check raso: `http://localhost:8080/api/health`
   - Health check profundo (DB, latência do Drive): `http://localhost:8080/api/health/deep`

---

## ☁️ Deploy na Squarecloud

O repositório já está configurado com o manifesto [`squarecloud.app`](squarecloud.app):

```ini
MAIN=server/index.js
MEMORY=512
VERSION=recommended
DISPLAY_NAME=Galeria de Vídeos FUNDOS
DESCRIPTION=Gerenciador e Playout NDI de Vídeos do Google Drive
START=node server/index.js
SUBDOMAIN=galeria-fundos
```

### Configurações no Painel da Squarecloud:
1. No painel da aplicação, defina as variáveis de ambiente:
   - `PORT=80`
   - `DATA_DIR=./.data`
   - `GOOGLE_CLIENT_ID=seu-google-client-id.apps.googleusercontent.com`
   - `VITE_GOOGLE_CLIENT_ID=seu-google-client-id.apps.googleusercontent.com`
   - `APP_URL=https://seu-subdominio.squareweb.app`
2. Envie os arquivos do projeto. O container instalará os pacotes e iniciará o servidor ouvindo em `0.0.0.0:80`.
3. Acesse `https://seu-subdominio.squareweb.app`.

---

## 📡 Recursos e Rotas do Backend

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/health` | Status de saúde do container HTTP |
| `GET` | `/api/health/deep` | Métricas de banco SQLite, tamanho de arquivos WAL e latência de rede |
| `GET` | `/api/cache` | Retorna snapshot completo do catálogo do usuário no SQLite |
| `POST` | `/api/cache` | Substitui atomicamente o snapshot do usuário no SQLite |
| `POST` | `/api/scan` | Executa varredura com workers paralelos no servidor e persiste no SQLite |
| `GET` | `/api/stats` | Agregação calculada em SQL com total de arquivos, bytes e resoluções |
| `GET` | `/api/search?q=...` | Busca textual server-side ordenada por relevância |
| `POST` | `/api/download-token` | Emite token temporário (5 min) para download seguro |
| `GET` | `/api/download/:id?token=...` | Proxy streaming seguro de download bit-a-bit do Drive |
| `GET` | `/api/duplicates` | Detector de vídeos duplicados por nome normalizado e duração |
| `GET` | `/api/timeline` | Atividade de uploads de vídeos agrupada por data |
| `GET` | `/api/videos/:id/similar` | Encontra vídeos similares por pasta, resolução e temas |
| `GET` | `/api/favorites` | Lista IDs dos vídeos favoritados |
| `PUT` | `/api/favorites` | Atualiza a lista de favoritos no SQLite |
| `POST` | `/api/favorites/import` | Importação em massa de favoritos (ignora duplicatas) |
| `GET` | `/api/preferences` | Carrega preferências do grid (densidade, itens por página) |
| `PUT` | `/api/preferences` | Salva preferências do usuário no SQLite |
| `GET` | `/api/playlist` | Carrega a playlist do estúdio de Playout NDI |
| `PUT` | `/api/playlist` | Atualiza a playlist do estúdio NDI |
| `POST` | `/api/playlist/export` | Exporta a playlist NDI atual em formato HLS `.m3u8` |

---

## 🔒 Segurança e Confiabilidade

- **Zero Secrets no Banco**: Nenhum token de acesso do Google é salvo no banco de dados SQLite.
- **Rate Limiting**: Proteção em memória contra abuso (1 scan por minuto, 100 requisições gerais por minuto por usuário).
- **Graceful Shutdown**: Interceptação de `SIGTERM` e `SIGINT` aguardando requisições em trânsito e fechando o banco com `db.close()`, prevenindo locks no SQLite ao reiniciar o container da Squarecloud.
