# 🛠️ Guia de Personalização — Valentech Radar

Este documento explica exatamente onde mexer no código para **alterar as lojas vasculhadas**, **adicionar novas lojas de hardware**, **ajustar os filtros anti-pegadinha**, **trocar sons de alerta** e **mudar portas ou intervalos**.

---

## 1. Como alterar quais lojas o Radar Automático vasculha

O Radar Automático por Modelo (ex: quando você busca `"RX 7600"` ou `"16GB DDR5"`) roda na função `runRadarSearch` no final do arquivo **`src/scrapers.mjs`**.

Por padrão, ele consulta **KaBuM!** (`searchKabum`) e **Amazon Brasil** (`searchAmazon`) em paralelo:

```js
// Arquivo: src/scrapers.mjs
export async function runRadarSearch(query, options = {}) {
  const [kabumRes, amazonRes] = await Promise.allSettled([
    searchKabum(query, options),
    searchAmazon(query, options)
  ]);
  // ...
}
```

- **Para desativar uma loja do Radar Automático:** basta comentar ou remover a chamada dela dentro do `Promise.allSettled` em `runRadarSearch`.
- **Para mudar a quantidade de produtos analisados por busca:**
  - Na KaBuM!: altere `page_size=40` dentro de `searchKabum` (`src/scrapers.mjs`).
  - Na Amazon: altere `parts.slice(0, 28)` dentro de `searchAmazon` (`src/scrapers.mjs`).

> **Por que Pichau, Terabyteshop e Mercado Livre não estão dentro do `runRadarSearch` direto do Node?**  
> Essas três lojas utilizam WAF/Cloudflare ou verificação de tráfego que retornam `HTTP 403` para requisições HTTP fora de um navegador real. O Valentech Radar **nunca tenta burlar CAPTCHAs ou proteções anti-bot** — em vez disso, ele usa a **Extensão Companion (`extensao-navegador/`)** rodando no seu próprio Chrome/Edge.

---

## 2. Como adicionar uma NOVA loja de hardware

Existem diversas lojas menores de hardware no Brasil (ex: *GK Infostore*, *Patoloco*, *Guerra Digital*, *Gigantec*, *Magazine Luiza*, etc.) que muitas vezes expõem `JSON-LD` (`schema.org/Product`) padrão no HTML e funcionam direto sem bloqueio!

Siga os **3 passos abaixo** para cadastrar uma loja nova (exemplo: `patoloco`):

### Passo 2.1 — Registrar nome, cor e domínio no Backend (`src/scrapers.mjs`)

1. Adicione a loja no objeto `STORE_META`:
   ```js
   export const STORE_META = {
     kabum: { id: 'kabum', name: 'KaBuM!', color: '#ff6500', directSupport: true },
     amazon: { id: 'amazon', name: 'Amazon BR', color: '#ff9900', directSupport: true },
     // Adicione sua nova loja aqui:
     patoloco: { id: 'patoloco', name: 'Patoloco', color: '#10b981', directSupport: true },
     // ...
   };
   ```
2. Adicione a regra de detecção pela URL em `detectStore(rawUrl)`:
   ```js
   export function detectStore(rawUrl) {
     try {
       const host = new URL(rawUrl).hostname.toLowerCase();
       if (host.includes('patoloco.com.br')) return 'patoloco';
       // ... demais lojas
     } catch {
       return 'outros';
     }
   }
   ```
3. *(Opcional)* Defina a cor da etiqueta no painel web em **`public/app.js`** na função `storeBadgeStyle(storeId)`:
   ```js
   function storeBadgeStyle(storeId) {
     const palette = {
       // ...
       patoloco: { bg: '#059669', fg: '#ffffff' },
       outros: { bg: '#6366f1', fg: '#ffffff' }
     };
     return palette[storeId] || palette.outros;
   }
   ```

### Passo 2.2 — Extração do Preço da Página do Produto (`src/scrapers.mjs`)

- **Se a loja já usa `JSON-LD` (`application/ld+json`) ou tags OpenGraph (`product:price:amount`):** você **não precisa escrever extrator nenhum**! O `scrapeProductByUrl(url)` já chama automaticamente `parseGenericHtmlProduct(store, finalUrl, html)` e lê nome, foto, estoque e preço!
- **Se a loja tiver um campo HTML específico para desconto no PIX** (diferente do preço no cartão do JSON-LD), crie uma função específica em `src/scrapers.mjs` e chame-a dentro de `scrapeProductByUrl(url)`:
  ```js
  async function scrapePatolocoProduct(url) {
    const { status, finalUrl, html } = await politeFetch(url);
    if (isAntibotResponse(status, html)) {
      return { ok: false, blockedByAntibot: true, store: 'patoloco', error: 'Requer extensão' };
    }
    // Primeiro aproveita o extrator genérico (JSON-LD + OpenGraph)
    const base = parseGenericHtmlProduct('patoloco', finalUrl, html);
    // Se quiser capturar o texto específico de PIX via Regex no HTML:
    const pixMatch = html.match(/R\$\s*([\d.]+,\d{2})\s*(?:no PIX|à vista)/i);
    if (pixMatch) {
      base.pricePix = parseBRL(pixMatch[1]);
    }
    return base;
  }
  ```
  E em `scrapeProductByUrl(url)`:
  ```js
  if (store === 'patoloco') return await scrapePatolocoProduct(url);
  ```

### Passo 2.3 — (Se a nova loja tiver bloqueio Anti-Bot) Adicionar na Extensão do Navegador

Se a loja nova retornar `403` no servidor Node e precisar ser lida pelo seu navegador:

1. **`extensao-navegador/manifest.json`**: adicione `"https://*.minhaloja.com.br/*"` nas listas `host_permissions` e `content_scripts[0].matches`.
2. **`extensao-navegador/content.js`**:
   - Adicione `if (h.includes('minhaloja.com.br')) return 'minhaloja';` em `detectStore()`.
   - Se necessário, adicione um bloco `else if (store === 'minhaloja')` em `extractProductFromDom()` apontando o seletor CSS do preço PIX (`document.querySelector('.preco-pix')?.textContent`).
3. **`src/server.mjs`**: na rota `GET /api/extension/pending` e em `runFullMonitorCycle`, inclua `'minhaloja'` na lista `('pichau', 'terabyte', 'mercadolivre')`.
4. Vá em `chrome://extensions` e clique no ícone de **Recarregar (🔄)** no card da extensão **Valentech Radar**.

---

## 3. Como alterar Categorias, Preços Mínimos e Filtros Anti-Pegadinha

No arquivo **`src/scrapers.mjs`**, o objeto `CATEGORY_DEFAULTS` controla a inteligência do Radar para evitar falsos alertas:

```js
export const CATEGORY_DEFAULTS = {
  gpu: {
    label: 'Placa de Vídeo (GPU)',
    minSanityPrice: 450,          // Ignora qualquer anúncio abaixo de R$ 450 (cabos, suportes, fans)
    searchPrefix: 'placa de video', // Prefixo adicionado na busca quando você digita só "RX 7600"
    excludeWords: [
      'pc gamer', 'computador', 'notebook', 'suporte gpu',
      'cabo riser', 'caixa vazia', 'sucata', 'com defeito'
    ]
  },
  // ram, cpu, mobo, ssd, psu, outros...
};
```

- **Quando os preços de mercado mudarem:** ajuste `minSanityPrice` (ou preencha o campo *Preço Mínimo Anti-Acessório* direto na janela de criação do Radar no painel web).
- **Para bloquear uma palavra nova globalmente** (ex: `'open box'` ou `'recondicionado'`): basta adicionar `'open box'` no array `excludeWords` da categoria desejada.
- **Para editar os botões de Atalho Rápido do Radar** (`+ RX 7600`, `+ RTX 4060`, `+ 16GB DDR5`): edite os botões `<button class="chip chip-action" data-preset-query="...">` no arquivo **`public/index.html`**.

---

## 4. Como trocar os Sons de Alerta, Porta e Intervalos

### 🔊 Trocar o som do alarme por um `.wav` seu
O Valentech Radar toca dois arquivos WAV na pasta `data/sounds/`:
- `data/sounds/alert-drop.wav` → Tocado em quedas normais de preço.
- `data/sounds/alert-target.wav` → Tocado quando uma peça ou radar **bate sua Meta PIX**.

Se quiser usar um som personalizado (uma sirene, efeito de jogo, meme, etc.):
1. Converta seu áudio para formato **`.wav` (PCM 16-bit)**.
2. Substitua o arquivo `data/sounds/alert-target.wav` (ou `alert-drop.wav`). O programa só gera o som padrão se o arquivo ainda **não existir**, então seu `.wav` customizado será preservado!

### 🌐 Mudar a porta do Painel Web (`3847`)
- O servidor usa a porta `3847` por padrão (`const PORT = Number(process.env.PORT || 3847)` em `src/server.mjs`).
- Caso mude a porta padrão no `src/server.mjs`, lembre-se também de atualizar `3847` em:
  - `Iniciar Monitor.bat`
  - `extensao-navegador/manifest.json` (`host_permissions`)
  - `extensao-navegador/service-worker.js` (`API_BASE`)
  - `extensao-navegador/popup.js` (`openDashboardBtn`)

---

## 5. Onde ficam salvos meus dados? (Backup & Reset)

Tudo fica salvo localmente em um único arquivo SQLite:
- **Caminho:** `data/monitor.db`
- **Backup:** basta copiar `data/monitor.db` para outro lugar.
- **Reset de fábrica:** feche o servidor, apague `data/monitor.db` e inicie novamente — um banco limpo será recriado automaticamente.
