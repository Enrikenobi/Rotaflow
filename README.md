# Igarapé (antigo RotaFlow)

Plataforma piloto de mobilidade corporativa e fretamento. Versão 2.1.1.

**Igarapé** vem do Tupi *ygara* (canoa) + *apé* (caminho): “caminho de canoa”. A identidade visual usa a paleta Mata `#0f4c3a`, Rio Negro `#1a1714`, Solimões `#c8a06a`, Tucumã `#f29e1f` (ação), Urucum `#d2452a` (alerta), Açaí `#4b1f3f`, Várzea `#f6f1e6` e Igapó `#e9efe4`, com as fontes Sora (títulos), Atkinson Hyperlegible Next (texto) e JetBrains Mono (códigos). Os tokens ficam em `public/brand.css`; logo em `public/logo.svg` e ícones do app em `public/icons/`.

Nomes internos (tabelas `rf_*`, variável `ROTAFLOW_CREATE_KEY`, chaves de sessão) foram mantidos para não quebrar o deploy nem sessões existentes.

## Portais

- Motorista, passageiro e transportadora: `/`
- Empresa contratante: `/contratante.html`

## Arquitetura

Frontend web responsivo (HTML, CSS, JavaScript), mapas Leaflet/OpenStreetMap, funções Node.js na Vercel e PostgreSQL (Neon). A operação inclui autenticação por perfil, cadastro de veículos e rotas, GPS consentido, fila local, histórico, check-in, ocorrências, auditoria e acesso restrito a rotas contratadas.

## Estrutura

- `public/`: interfaces, marca, manifesto e estilos.
- `api/session.js`: autenticação e operação de transporte.
- `api/contractor.js`: gestão e autenticação de contratantes.
- `database/schema.sql`: esquema para banco novo, sem registros reais.
- `vercel.json`: configuração do deploy.

## Configuração de desenvolvimento

1. Utilize Node.js 22 e execute `npm install`.
2. Crie um banco PostgreSQL de desenvolvimento e execute `database/schema.sql`.
3. Configure `DATABASE_URL` e `ROTAFLOW_CREATE_KEY` como variáveis de ambiente privadas (consulte `.env.example`). Use uma chave nova, longa e aleatória.
4. Execute `npx vercel dev`, utilizando um projeto de desenvolvimento isolado e suas próprias variáveis privadas.
5. Crie a primeira transportadora pela interface, utilizando a chave configurada.

Não utilize credenciais de produção para desenvolvimento. Não versionar arquivos .env, tokens, dumps ou registros de GPS.

## Deploy

Importe este repositório na Vercel com framework Other, diretório de saída public, Node.js 22 e variáveis de ambiente privadas. O deploy existente não é automaticamente alterado por este backup.

## Limitações do piloto

O GPS web depende de página aberta e permissões do navegador; não há garantia de rastreamento em segundo plano. As linhas de pontos no mapa não são rotas rodoviárias calculadas. O check-in é autodeclarado. É necessária validação funcional em dispositivos físicos, revisão de segurança e política de retenção/privacidade antes de produção comercial.

## Origem deste snapshot

Frontend recuperado do deploy 2.1.1; funções de backend recuperadas a partir do código utilizado para os deploys anteriores, pois a consulta de arquivos fonte na Vercel devolveu conteúdo truncado. O esquema reproduz as migrações da série 2.x. Não foi feita restauração de dados de produção.
