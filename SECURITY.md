# Política de Segurança

## 🔐 Boas Práticas no Repositório

- **Nunca versione segredos**: mantenha `.env`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET` e `LIVE_CHANNEL_SECRET` fora do Git. Use sempre `.env.example` como referência sem valores reais.
- **Dados em runtime**: os arquivos de banco de dados em `data/gallery.db*` e thumbnails em cache (`data/thumbnails/`) são ignorados pelo `.gitignore` e não devem ser enviados ao repositório.
- **Canais Live / OBS**: as URLs `/live/:channel?k=...` utilizam chaves HMAC. Caso uma URL seja exposta acidentalmente, revogue a chave imediatamente via Estúdio Live (`POST /api/live/:channel/revoke`).

## 🚨 Reportando Vulnerabilidades

Se você encontrar alguma falha de segurança:
1. **Não** abra uma issue pública com detalhes exploráveis.
2. Entre em contato diretamente com o mantenedor pelo e-mail associado ao repositório (`missolapedro@gmail.com`) descrevendo:
   - Descrição do problema e impacto potencial;
   - Passos para reproduzir;
   - Sugestão de correção (se houver).

Responderemos o mais rápido possível para avaliar e corrigir o problema.
