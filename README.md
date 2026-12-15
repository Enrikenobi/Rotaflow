# Igarapé (antigo RotaFlow)

Plataforma piloto de mobilidade corporativa e fretamento. Versão 2.3.0.

**Igarapé** vem do Tupi *ygara* (canoa) + *apé* (caminho): “caminho de canoa”. A identidade visual usa a paleta Mata `#0f4c3a`, Rio Negro `#1a1714`, Solimões `#c8a06a`, Tucumã `#f29e1f` (ação), Urucum `#d2452a` (alerta), Açaí `#4b1f3f`, Várzea `#f6f1e6` e Igapó `#e9efe4`, com as fontes Sora (títulos), Atkinson Hyperlegible Next (texto) e JetBrains Mono (códigos). Os tokens ficam em `public/brand.css`; logo em `public/logo.svg` e ícones do app em `public/icons/`.

Nomes internos (tabelas `rf_*`, variável `ROTAFLOW_CREATE_KEY`, chaves de sessão) foram mantidos para não quebrar o deploy nem sessões existentes.

## Portais

- Motorista, passageiro e transportadora: `/`
- Empresa contratante: `/contratante.html`

## Arquitetura

Frontend web responsivo (HTML, CSS, JavaScript sem build), mapas Leaflet/OpenStreetMap, funções Node.js na Vercel e PostgreSQL (Neon). A operação inclui autenticação por perfil, cadastro de veículos e rotas, GPS consentido, fila local, histórico, check-in, ocorrências, auditoria e acesso restrito a rotas contratadas.

## Estrutura

- `public/`: páginas (`index.html`, `contratante.html`, `offline.html`), `css/base.css` (estrutura), `css/brand.css` (identidade Igarapé e modo noturno), `js/app.js` e `js/contratante.js`, `sw.js` (service worker), `vendor/leaflet/` (Leaflet 1.9.4, licença BSD-2), logo, ícones e manifesto.
- `api/session.js` e `api/contractor.js`: pontos de entrada das funções; a lógica fica em `server/`.
- `server/`: `http.js` (roteador por ação e erros), `util.js` (senhas, validação, limite de tentativas), `session/` (login, cadastros, viagens e GPS), `contractor/` (portal da contratante), `migrate.js` e `cleanup.js`.
- `api/cron/cleanup.js`: limpeza diária de sessões vencidas (e de GPS antigo, se configurado), agendada no `vercel.json`.
- `database/migrations/`: migrações numeradas. `database/schema.sql` continua como referência do esquema base.
- `test/`: testes da API com Postgres em memória (PGlite). Rodam no GitHub Actions a cada pull request.

## Configuração de desenvolvimento

1. Utilize Node.js 22 e execute `npm install`.
2. Rode `npm test` (não precisa de banco).
3. Crie um banco PostgreSQL de desenvolvimento e aplique as migrações com `DATABASE_URL=... npm run migrate`.
4. Configure as variáveis de ambiente privadas (consulte `.env.example`): `DATABASE_URL`, `ROTAFLOW_CREATE_KEY` (chave nova, longa e aleatória), `CRON_SECRET` e, se quiser apagar GPS antigo, `GPS_RETENTION_DAYS`.
5. Execute `npx vercel dev`, utilizando um projeto de desenvolvimento isolado e suas próprias variáveis privadas.
6. Crie a primeira transportadora pela interface, utilizando a chave configurada.

Banco que já existe (criado pelo `schema.sql`): a migração 001 só usa `CREATE ... IF NOT EXISTS`, então `npm run migrate` pode ser rodado nele com segurança; ela registra o histórico em `rf_migrations` e cria os índices da 002.

Não utilize credenciais de produção para desenvolvimento. Não versionar arquivos .env, tokens, dumps ou registros de GPS.

## Deploy

Importe este repositório na Vercel com framework Other, diretório de saída public, Node.js 22 e variáveis de ambiente privadas. O `vercel.json` define cabeçalhos de segurança (incluindo Content-Security-Policy) e o Cron diário de limpeza. O deploy existente não é automaticamente alterado por este backup.

## App instalável (PWA)

O site pode ser instalado na tela inicial do Android e do iPhone. O service worker guarda as páginas, estilos e scripts para o app abrir sem sinal; os dados da API nunca são guardados e sempre vêm ao vivo. A fila de GPS do motorista fica no `localStorage` do aparelho e é enviada quando a conexão volta, mesmo se o app for fechado. Ao mudar arquivos de `public/`, aumente `VERSION` em `public/sw.js` para os aparelhos baixarem a versão nova.

O passageiro vê a chegada prevista: distância em linha reta até a parada x 1,3, na velocidade atual do veículo (ou 25 km/h, se parado). É uma estimativa, sem cálculo de rota pelas ruas.

## Limitações do piloto

O GPS web depende de página aberta e permissões do navegador; não há garantia de rastreamento em segundo plano. As linhas de pontos no mapa não são rotas rodoviárias calculadas. O check-in é autodeclarado. É necessária validação funcional em dispositivos físicos, revisão de segurança e política de retenção/privacidade antes de produção comercial.

## Origem deste snapshot

Frontend recuperado do deploy 2.1.1; funções de backend recuperadas a partir do código utilizado para os deploys anteriores, pois a consulta de arquivos fonte na Vercel devolveu conteúdo truncado. O esquema reproduz as migrações da série 2.x. Não foi feita restauração de dados de produção.
