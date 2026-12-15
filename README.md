# Igarapé (antigo RotaFlow)

Plataforma piloto de mobilidade corporativa e fretamento. Versão 2.4.0.

**Igarapé** vem do Tupi *ygara* (canoa) + *apé* (caminho): “caminho de canoa”. A identidade visual usa a paleta Mata `#0f4c3a`, Rio Negro `#1a1714`, Solimões `#c8a06a`, Tucumã `#f29e1f` (ação), Urucum `#d2452a` (alerta), Açaí `#4b1f3f`, Várzea `#f6f1e6` e Igapó `#e9efe4`, com as fontes Sora (títulos), Atkinson Hyperlegible Next (texto) e JetBrains Mono (códigos). Os tokens ficam em `public/brand.css`; logo em `public/logo.svg` e ícones do app em `public/icons/`.

Nomes internos (tabelas `rf_*`, variável `ROTAFLOW_CREATE_KEY`, chaves de sessão) foram mantidos para não quebrar o deploy nem sessões existentes.

## Portais

- Motorista e transportadora: `/`
- Passageiro: `/passageiro/` (site próprio, instalável no celular; o passageiro que entra por `/` é levado para lá)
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

## Embarque por QR code

Em Frota, o administrador gera o QR de embarque de cada veículo e imprime o cartão para colar no ônibus. O QR abre `https://seu-site/passageiro/#embarque=CODIGO` (QRs antigos com `/#embarque=` são redirecionados): a câmera do celular abre o site do passageiro, o passageiro entra (se ainda não estiver logado) e o embarque é registrado. No app, o botão “Ler QR do ônibus” usa a câmera onde o navegador permite (Android/Chrome) e sempre aceita o código de 8 caracteres digitado. Se o passageiro compartilhar a localização e o GPS do veículo estiver atualizado, o embarque só é aceito a até 1 km do veículo. “Trocar código” invalida o QR impresso. Exige a migração 003 (`npm run migrate`).

## Mapa próprio e rotas pelas ruas (opcionais)

- `MAP_TILE_URL` e `MAP_ATTRIBUTION`: tiles de um provedor (MapTiler e Stadia já liberados na CSP; outro provedor precisa ser incluído em `img-src` no `vercel.json`). Sem elas, o mapa usa o OpenStreetMap, cujo servidor público não é destinado a uso comercial intenso.
- `GOOGLE_MAPS_KEY`: chave de navegador da Maps JavaScript API, restrita ao domínio do site e a essa API. O mapa da tela vira o Google (via GoogleMutant, com as cores da marca); se a chave falhar, o site cai para Mapbox e depois OpenStreetMap. A chegada com trânsito continua no servidor pelo Mapbox.
- `MAPBOX_TOKEN` (token público `pk.` do Mapbox): mapa do Mapbox (claro e escuro), traçado das rotas pelas ruas e chegada prevista com o trânsito de agora no site do passageiro (ação `eta`, Directions API perfil `driving-traffic`, sempre chamada pelo servidor, com cache de 25 s). Rotas antigas ganham o traçado na primeira consulta. Opcionais: `MAPBOX_STYLE`, `MAPBOX_STYLE_DARK`, `MAPBOX_REFERER`. Sem o token, vale a estimativa em linha reta x1,3.
- `ORS_API_KEY`: ao salvar uma rota, o traçado pelas ruas é buscado no OpenRouteService e desenhado no mapa. Se o provedor falhar, a rota é salva com linhas retas. Exige a migração 003.

## Limitações do piloto

O GPS web depende de página aberta e permissões do navegador; não há garantia de rastreamento em segundo plano. As linhas de pontos no mapa não são rotas rodoviárias calculadas. O check-in é autodeclarado. É necessária validação funcional em dispositivos físicos, revisão de segurança e política de retenção/privacidade antes de produção comercial.

## Origem deste snapshot

Frontend recuperado do deploy 2.1.1; funções de backend recuperadas a partir do código utilizado para os deploys anteriores, pois a consulta de arquivos fonte na Vercel devolveu conteúdo truncado. O esquema reproduz as migrações da série 2.x. Não foi feita restauração de dados de produção.

## Site do passageiro (`/passageiro/`)

Feito para o celular, com a marca Igarapé e modo escuro (automático, claro ou escuro). Usa a mesma API (`/api/session`); a única mudança no servidor é o campo `boarded` em cada viagem do `data`.

- **Agora**: mapa com o ônibus e, embaixo, quanto falta para chegar ao ponto escolhido (ou à localização atual). Vibra e avisa quando o ônibus está a 3 min ou 500 m. A bordo, mostra o tempo até o fim da linha.
- **Linhas**: todas as linhas da empresa; a escolhida fica salva no aparelho.
- **Embarcar**: QR pela câmera (onde o navegador tem BarcodeDetector) ou código digitado; se o ônibus não tiver QR, registra o embarque no ônibus em foco.
- **Conta**: tema, relatar problema, instalar na tela inicial e sair.

Atualiza a cada 5 s só com a tela visível. O ponto e a localização do passageiro ficam no aparelho. Se um motorista ou administrador entrar por ali, é levado para `/`.
