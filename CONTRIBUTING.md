# Guia de Contribuição

Obrigado pelo interesse em contribuir com a **Galeria de Vídeos FUNDOS**!

## 🛠️ Ambiente Local

1. Faça um fork e clone o repositório.
2. Instale as dependências:
   ```bash
   npm install
   ```
3. Copie `.env.example` para `.env` e preencha suas credenciais OAuth do Google.
4. Inicie o ambiente de desenvolvimento:
   ```bash
   npm run dev
   ```

## 📁 Organização de Arquivos

- `frontend/`: Código React/TypeScript (componentes em `components/gallery/`, `components/layout/`, `components/studio/`, hooks em `hooks/`, páginas em `pages/`, serviços em `services/`).
- `backend/`: Código Express/TypeScript (rotas em `routes/`, serviços em `services/`, middlewares em `middlewares/`, banco SQLite em `database/`, auth em `auth/`, caminhos em `config/`).
- Nunca coloque arquivos `.js` compilados dentro de `frontend/` ou `backend/`. A compilação vai exclusivamente para `dist/`.
- Nunca faça commit de `.env`, bancos SQLite (`data/*.db*`) ou cache de thumbnails (`data/thumbnails/*`).

## ✅ Validação Antes do Commit / PR

Execute os comandos abaixo e garanta que todos passem sem erros:

```bash
npm run lint
npm run build
npm run test:pipeline
```

## 📝 Padrão de Commits

Utilize mensagens claras seguindo [Conventional Commits](https://www.conventionalcommits.org/):
- `feat:` nova funcionalidade
- `fix:` correção de bug
- `refactor:` refatoração sem alteração de comportamento
- `docs:` atualização de documentação
- `chore:` tarefas de manutenção e configuração

## 🔀 Fluxo de Pull Request

1. Crie uma branch a partir de `main`.
2. Faça alterações pequenas, focadas e bem testadas.
3. Preencha o template de Pull Request descrevendo o contexto e os testes executados.
