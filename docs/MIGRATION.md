# Guia de Migração: Firebase Auth para Google Identity Services (GIS)

Este documento detalha o processo completo para migrar a autenticação do **Firebase** para o **Google Identity Services (GIS)** puro, incluindo a configuração no Google Cloud Console, configuração de variáveis de ambiente e deploy na Squarecloud.

---

## 1. O que mudou na Arquitetura

1. **Adeus Firebase**: Eliminamos completamente as dependências `firebase` e `firebase-admin`. Nenhum SDK cliente do Firebase é carregado.
2. **Google Identity Services Puro (GIS)**: O login ocorre diretamente através do script oficial e ultraleve `https://accounts.google.com/gsi/client` usando `google.accounts.oauth2.initTokenClient`.
3. **Chave Primária de Usuário**:
   - Anterior: `uid` (gerado internamente pelo Firebase Auth).
   - Atual: `sub` (Google Subject ID estável, imutável e retornado diretamente pela infraestrutura do Google).
4. **Validação Stateless no Backend**:
   - O frontend envia `Authorization: Bearer <access_token>`.
   - O backend valida a autenticidade através do endpoint oficial `https://www.googleapis.com/oauth2/v3/tokeninfo`, valida se `aud` corresponde ao seu `GOOGLE_CLIENT_ID`, mantém cache em memória por 5 minutos e faz upsert no SQLite (`.data/gallery.db`).

---

## 2. Passo a Passo no Google Cloud Console

Se você já possui um projeto do Google Cloud (ou do Firebase), você não precisa criar um novo projeto, apenas configurar as credenciais OAuth. Se estiver começando do zero:

### Passo 2.1: Criar ou Acessar o Projeto
1. Acesse o [Google Cloud Console](https://console.cloud.google.com/).
2. No topo da página, clique no seletor de projetos e escolha seu projeto existente ou clique em **Novo Projeto** (ex: `galeria-videos-fundos`).

### Passo 2.2: Ativar as APIs Necessárias
1. No menu lateral, acesse **APIs e Serviços** > **Biblioteca**.
2. Pesquise por **Google Drive API** e clique em **Ativar**.
3. Pesquise por **Google Identity Services / Google People API** (se necessário) e certifique-se de que o acesso básico de perfil/email esteja disponível.

### Passo 2.3: Configurar a Tela de Consentimento OAuth
1. No menu lateral, clique em **APIs e Serviços** > **Tela de consentimento OAuth**.
2. Selecione o tipo de usuário: **Externo** (ou **Interno** se estiver usando Google Workspace). Clique em **Criar**.
3. Preencha as informações básicas:
   - **Nome do app**: `Galeria de Vídeos FUNDOS`
   - **Email para suporte**: Seu email
   - **Dados de contato do desenvolvedor**: Seu email
4. Clique em **Salvar e continuar**.
5. Na aba **Escopos**, clique em **Adicionar ou remover escopos** e adicione:
   - `.../auth/drive.readonly` (Acesso somente leitura aos arquivos do Google Drive)
   - `.../auth/userinfo.profile` (Ver suas informações pessoais de perfil)
   - `.../auth/userinfo.email` (Ver seu endereço de email principal)
6. Clique em **Salvar e continuar**.
7. Na aba **Usuários de teste**, adicione os emails do Google que terão permissão para acessar a galeria enquanto o app estiver em modo de teste.
8. Clique em **Salvar e continuar**.

### Passo 2.4: Criar o ID do Cliente OAuth 2.0 (Web)
1. No menu lateral, vá em **APIs e Serviços** > **Credenciais**.
2. Clique em **+ Criar Credenciais** no topo e selecione **ID do cliente OAuth**.
3. Em **Tipo de aplicativo**, selecione **Aplicativo Web**.
4. Em **Nome**, defina `Galeria Web Client`.
5. Em **Origens JavaScript autorizadas** (**MUITO IMPORTANTE**):
   - Adicione sua URL de desenvolvimento:
     - `http://localhost:3000`
     - `http://127.0.0.1:3000`
   - Adicione sua URL de produção na Squarecloud:
     - `https://seu-subdominio.squareweb.app` (ex: `https://galeria-fundos.squareweb.app`)
6. Em **URIs de redirecionamento autorizados**:
   - Adicione as mesmas URLs de origem (embora o GIS popup use fluxo de mensagem cruzada postMessage, o Google exige as origens cadastradas).
7. Clique em **Criar**.
8. Uma janela exibirá seu **ID do cliente** (algo no formato `XXXXXXXXXXXX-XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX.apps.googleusercontent.com`).
   *Copie este ID do cliente. Você NÃO precisa do Client Secret.*

---

## 3. Configuração de Variáveis de Ambiente

Crie ou atualize o arquivo `.env` na raiz do projeto (baseando-se no `.env.example`):

```env
# Porta do servidor (em produção na Squarecloud deve ser 80)
PORT=80

# Diretório de persistência do SQLite
DATA_DIR=./.data

# Client ID gerado no Google Cloud Console
GOOGLE_CLIENT_ID=612325707487-5js8neerps8uuiil5t2k62tcl7q6o3ic.apps.googleusercontent.com
VITE_GOOGLE_CLIENT_ID=612325707487-5js8neerps8uuiil5t2k62tcl7q6o3ic.apps.googleusercontent.com

# URL pública da sua aplicação em produção
APP_URL=https://galeria-fundos.squareweb.app
```

---

## 4. Rebuild e Execução Local

1. Limpe o build anterior e compile o projeto:
   ```bash
   npm run build
   ```
2. Para testar o ambiente de desenvolvimento completo:
   ```bash
   npm run dev
   ```
   - O Vite iniciará em `http://localhost:3000`.
   - O Express iniciará em `http://localhost:8080`.
   - O proxy encaminhará chamadas `/api/*` transparentemente para o backend.

3. Para testar o modo produção exatamente como rodará na Squarecloud:
   ```bash
   npm start
   ```

---

## 5. Deploy na Squarecloud

1. O repositório já inclui o arquivo `squarecloud.app`:
   ```ini
   MAIN=server/index.js
   MEMORY=512
   VERSION=recommended
   DISPLAY_NAME=Galeria de Vídeos FUNDOS
   DESCRIPTION=Gerenciador e Playout NDI de Vídeos do Google Drive
   START=node server/index.js
   SUBDOMAIN=galeria-fundos
   ```
2. No painel da Squarecloud, configure as variáveis de ambiente:
   - `PORT=80`
   - `DATA_DIR=./.data`
   - `GOOGLE_CLIENT_ID=seu-client-id.apps.googleusercontent.com`
   - `VITE_GOOGLE_CLIENT_ID=seu-client-id.apps.googleusercontent.com`
   - `APP_URL=https://seu-subdominio.squareweb.app`
3. Faça o commit/upload do projeto e acompanhe os logs no painel. O servidor escutará em `0.0.0.0:80` e responderá na URL pública designada.
