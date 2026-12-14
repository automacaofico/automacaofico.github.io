# Radar FICO — guia para o Claude Code

App de programação e acompanhamento de frentes de serviço da ferrovia FICO (EF-354). Dono: Thyago Viégas.
Publicado em https://automacaofico.github.io/radar/ (GitHub Pages, repo `automacaofico/automacaofico.github.io`, branch `main`, pasta `radar/`).
Responda sempre em português.

## Telas
| Pasta | Tela | Login |
|---|---|---|
| `index.html` + `app.js` | Mapa público | não |
| `operacao/` | Painel de frentes (cadastro, check-in, LDLs do CCO) | sim |
| `sala/` | Gestão à vista para TV (tela cheia, sem rolagem) | não |
| `historico/` | Histórico, filtros, exportação CSV, mapa do período | sim |
| `admin/` | Usuários, pessoas/empresas, catálogos | sim (admin) |

## Arquitetura
- Site estático, sem build: HTML + JavaScript (ES modules) + CSS. Mapa com MapLibre GL (`/mapa-pendencias/assets/vendor/maplibre/`).
- Backend: Cloudflare Worker `https://fico-tracking-api.automacaofico.workers.dev` (código em `/tracking-worker`/`/worker`, fora deste escopo salvo pedido explícito).
- `shared.js`: constantes (API, RISK, STATUS, PACKAGES), `api()`, `mapStyle()`, `axisTools()` (KM ↔ coordenada), `addRadarLayers()` (linha, frentes, LDLs, marcos de KM), `showLdlsOnMap()`, `zoomLdl()`.
- Eixo da ferrovia: `/mapa-superestrutura/assets/data/fico-axis-full.json` (`station_m` em metros).
- LDLs vêm do painel do CCO (`/rastreamento/cco/`) pelo endpoint público `GET /api/v1/cco/public/operations`. O Radar só lê; não vincula LDL a frente.
- Token de sessão em `sessionStorage['ficoRadarToken']` (por aba). Nunca digitar senha de ninguém; o usuário faz login.
- `sw.js`: service worker network-first (intercepta também fetch de outra origem).

## Estilos
- Base: `base.css`. Camada nova (carregada por último em todas as telas): `polish.css` — tokens, tipografia Manrope, sombras, foco, wordmark, etiquetas de LDL.
- CSS por tela: `sala/sala.css`, `historico/historico.css`, `admin/admin.css`. `operacao/app.js` ainda injeta um `<style>` próprio (por isso `polish.css` usa prefixo `body` / `!important`).
- Identidade: ícone `mark.svg` (radar + trilhos, azul #3578bc e laranja #f89b32), palavra RADAR vetorizada (svg `.radar-word` inline nos 5 HTMLs) + `fico-branca.png`.
- `DESIGN_SYSTEM.md` está desatualizado na tipografia (cita Barlow/DM Sans; hoje é Manrope). `LESSONS.md` continua valendo.

## Regras de trabalho
1. **Cache:** ao mudar um `.js` ou `.css`, aumente o `?v=AAAAMMDD-N` no `<script>`/`<link>` de quem o carrega (e o `shared.js?v=` dentro dos `app.js`). Sem isso o navegador serve a versão antiga.
2. **Texto mínimo 12 px**; nada cortado na sala (listas paginam; testar 1920×1080, 1920×880, 1366×768, 1280×720).
3. Validar telas comuns em 390, 768 e 1440 px. Vermelho só para bloqueio, erro ou criticidade.
4. Escapar todo texto vindo da API antes de pôr em `innerHTML` (há `esc()` em cada app).
5. Editar arquivos com scripts Node ou com a ferramenta de edição; no PowerShell, cuidado com `$` dentro de strings (já corrompeu CSS uma vez) — prefira scripts `.js` em `%TEMP%`.
6. Antes de dizer que terminou: `node --check` nos `.js` alterados e olhar a tela renderizada.

## Testar localmente
- `python -m http.server 8123 --bind 127.0.0.1` na raiz do repo e abrir `http://127.0.0.1:8123/radar/...`.
- Em `localhost`/`127.0.0.1` o `shared.js` aponta a API para `http://127.0.0.1:8791`. Para usar dados reais nas telas públicas (sala, mapa), redirecione essas chamadas para a API de produção (ex.: `page.route` no Playwright). Telas com login: usar dados fictícios na rota simulada, nunca credenciais reais.
- Encerrar o servidor de teste ao final.

## Publicar
- Só com aprovação explícita do Thyago ("pode publicar").
- `git add -- <arquivos do radar>` (nunca `git add .`: o repo tem outros projetos), commit em português, `git pull --rebase origin main`, `git push origin main`.
- O GitHub Pages atualiza em ~1 min; conferir ao vivo depois.
