# videohub (galeria-de-videos-fundos)

- Stack: backend Express + TypeScript em `backend/` (ESM, imports com `.js`), frontend React/Vite em `frontend/`, SQLite (better-sqlite3) em `data/gallery.db`, auth com better-auth.
- O projeto não versiona `dist/`: nada é compilado no servidor por conta própria.
- START = `npm start`, e o script `start` do package.json é `npm run build:frontend && tsx backend/index.ts` (ajustado em 15/12/2026). Antes era `node dist/backend/index.js`, que falhava com MODULE_NOT_FOUND porque `dist/` não existe.
- `tsx`, `vite` e `typescript` estão em `dependencies` (não devDependencies), então o build roda no Square Cloud; não mover para devDependencies.
- `backend/config/paths.ts` resolve PROJECT_ROOT tanto em `backend/config` (rodando via tsx) quanto em `dist/backend/config`; o frontend é servido de `dist/frontend`.
- Aviso de `npm warn install-scripts` (better-sqlite3, esbuild) aparece no install e é inofensivo: better-sqlite3 13.x já traz binário pré-compilado.
- NODE_ENV está como `development` nas variáveis de ambiente do app; o servidor sobe na porta 80 porque PORT=80 está definido.
- Origens confiáveis do Better Auth (`backend/middlewares/security.ts` -> `getTrustedOrigins`) vêm SÓ de `BETTER_AUTH_URL` e `APP_URL` (mais localhost quando NODE_ENV != production). Se essas variáveis não apontarem para o domínio público, o login falha com `ERROR [Better Auth]: Invalid callbackURL: <url>/`. Em 15/12/2026 ambas foram definidas como `https://galeria-fundos.squareweb.app`.
- START atual do manifest: `npm run build && node dist/backend/index.js` (compila frontend e backend antes de subir).
