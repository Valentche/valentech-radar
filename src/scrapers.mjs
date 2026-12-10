// Coletores de preços e radar de busca para lojas de hardware no Brasil.
// Nota importante: Respeita bloqueios anti-bot/CAPTCHA sem nunca tentar burlá-los;
// quando uma loja exige navegador real (ex: Cloudflare/verificação no ML, Pichau ou Terabyte),
// sinaliza `blockedByAntibot: true` para sincronização via Extensão Companion no navegador do usuário.

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

export const STORE_META = {
  kabum: { id: 'kabum', name: 'KaBuM!', color: '#ff6500', directSupport: true },
  amazon: { id: 'amazon', name: 'Amazon BR', color: '#ff9900', directSupport: true },
  pichau: { id: 'pichau', name: 'Pichau', color: '#e51b24', directSupport: false },
  terabyte: { id: 'terabyte', name: 'Terabyteshop', color: '#22c55e', directSupport: false },
  mercadolivre: { id: 'mercadolivre', name: 'Mercado Livre', color: '#ffe600', directSupport: false },
  outros: { id: 'outros', name: 'Outra Loja', color: '#6366f1', directSupport: true }
};

export const CATEGORY_DEFAULTS = {
  gpu: {
    label: 'Placa de Vídeo (GPU)',
    minSanityPrice: 450,
    searchPrefix: 'placa de video',
    excludeWords: [
      'pc gamer', 'computador', 'notebook', 'laptop', 'suporte para placa', 'suporte gpu',
      'suporte vga', 'cabo riser', 'riser cable', 'cabo adaptador', 'cabo fonte', 'caixa vazia',
      'adesivo', 'chaveiro', 'cooler para placa', 'fan de reposicao', 'fan reposicao',
      'backplate', 'sucata', 'com defeito', 'para retirada'
    ]
  },
  ram: {
    label: 'Memória RAM',
    minSanityPrice: 65,
    searchPrefix: 'memoria ram',
    excludeWords: [
      'pc gamer', 'computador', 'notebook completo', 'dissipador para memoria',
      'cooler para memoria', 'adaptador so-dimm', 'caixa vazia', 'com defeito', 'sucata'
    ]
  },
  cpu: {
    label: 'Processador (CPU)',
    minSanityPrice: 220,
    searchPrefix: 'processador',
    excludeWords: [
      'pc gamer', 'computador', 'notebook', 'kit upgrade', 'cooler box avulso',
      'pasta termica', 'adesivo', 'chaveiro', 'moldura contact frame', 'sucata', 'com defeito'
    ]
  },
  mobo: {
    label: 'Placa-Mãe',
    minSanityPrice: 220,
    searchPrefix: 'placa mae',
    excludeWords: [
      'pc gamer', 'computador', 'notebook', 'espelho traseiro', 'cabo sata',
      'bateria bios', 'speaker placa mae', 'sucata', 'com defeito'
    ]
  },
  ssd: {
    label: 'SSD / Armazenamento',
    minSanityPrice: 70,
    searchPrefix: 'ssd',
    excludeWords: [
      'pc gamer', 'computador', 'notebook', 'case para ssd', 'gaveta externa',
      'dissipador ssd', 'adaptador m.2', 'cabo sata', 'com defeito'
    ]
  },
  psu: {
    label: 'Fonte de Alimentação',
    minSanityPrice: 120,
    searchPrefix: 'fonte gamer',
    excludeWords: [
      'pc gamer', 'computador', 'cabo de forca', 'extensor sleeved',
      'adaptador 12vhpwr', 'fonte para notebook', 'fonte carregador'
    ]
  },
  outros: {
    label: 'Outro Hardware',
    minSanityPrice: 20,
    searchPrefix: '',
    excludeWords: ['caixa vazia', 'sucata', 'com defeito']
  }
};

export function detectStore(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host.includes('kabum.com.br')) return 'kabum';
    if (host.includes('amazon.com.br') || host.includes('amzn.to')) return 'amazon';
    if (host.includes('pichau.com.br')) return 'pichau';
    if (host.includes('terabyteshop.com.br')) return 'terabyte';
    if (host.includes('mercadolivre.com.br') || host.includes('mercadolibre.com')) return 'mercadolivre';
    return 'outros';
  } catch {
    return 'outros';
  }
}

export function normalizeText(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function parseBRL(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/\u00a0/g, ' ')
    .replace(/[^\d.,]/g, '')
    .trim();
  if (!cleaned) return null;

  // Caso brasileiro típico: "2.199,99" ou "935,00"
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      const val = Number(cleaned.replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(val) && val > 0 ? val : null;
    }
    const val = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (cleaned.includes(',')) {
    const val = Number(cleaned.replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAntibotResponse(status, html = '') {
  if (status === 403 || status === 429 || status === 503) {
    if (
      html.includes('cf-turnstile') ||
      html.includes('Just a moment...') ||
      html.includes('Attention Required! | Cloudflare') ||
      html.includes('challenge-platform') ||
      status === 403
    ) {
      return true;
    }
  }
  if (
    html.includes('suspicious-traffic-frontend') ||
    html.includes('gz-account-verification') ||
    html.includes('validateCaptcha') ||
    html.includes('Digite os caracteres que você vê nesta imagem') ||
    html.includes('cf-chl-widget')
  ) {
    return true;
  }
  return false;
}

export function passesHardwareFilter(title, price, { query = '', category = 'gpu', minPrice = null, excludeKeywords = '' } = {}) {
  if (!title) return false;
  const normTitle = normalizeText(title);
  const catConfig = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS.outros;

  // 1. Preço mínimo de sanidade (evita cabos, adesivos e suportes baratos)
  const effectiveMin = minPrice !== null && minPrice !== undefined && Number(minPrice) > 0
    ? Number(minPrice)
    : catConfig.minSanityPrice;
  if (price !== null && price !== undefined && price < effectiveMin) {
    return false;
  }

  // 2. Todos os tokens relevantes da busca precisam aparecer no título
  // Usa versão compacta (sem espaços/hífens) também, para "16gb" casar com "16 GB" e "4060ti" com "4060 Ti"
  const compactTitle = normTitle.replace(/[\s\-_/]+/g, '');
  const stopTokens = new Set(['de', 'da', 'do', 'com', 'para', 'placa', 'video', 'memoria', 'ram']);
  const tokens = normalizeText(query)
    .split(/\s+/)
    .filter(t => t.length >= 2 && !stopTokens.has(t));

  for (const token of tokens) {
    const compactToken = token.replace(/[\s\-_/]+/g, '');
    if (!normTitle.includes(token) && !compactTitle.includes(compactToken)) {
      return false;
    }
  }

  // Se o usuário buscou especificamente um modelo base sem "ti" ou "super" ou "xt"?
  // Não bloqueamos variantes melhores (ex: RX 7600 XT pelo preço de RX 7600 seria ótimo!),
  // a menos que o usuário coloque "xt" nas palavras negativas.

  // 3. Palavras negativas padrão da categoria + customizadas pelo usuário
  const customExcludes = String(excludeKeywords || '')
    .split(',')
    .map(s => normalizeText(s))
    .filter(Boolean);

  const allExcludes = [...catConfig.excludeWords.map(normalizeText), ...customExcludes];
  for (const bad of allExcludes) {
    // Se o próprio usuário digitou "notebook" na query (ex: memória para notebook), não bloqueia "notebook"
    if (bad && !normalizeText(query).includes(bad) && normTitle.includes(bad)) {
      return false;
    }
  }

  return true;
}

async function politeFetch(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    headers: DEFAULT_HEADERS,
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  });
  const html = await res.text();
  return { status: res.status, finalUrl: res.url || url, html };
}

// ============================================================================
// 1. KABUM! (Produto Individual + Busca)
// ============================================================================

export async function scrapeKabumProduct(url) {
  const { status, finalUrl, html } = await politeFetch(url);
  if (isAntibotResponse(status, html)) {
    return {
      ok: false,
      blockedByAntibot: true,
      store: 'kabum',
      error: 'Proteção anti-bot detectada na KaBuM!. Use a Extensão Companion.'
    };
  }
  if (status === 404) {
    return { ok: false, store: 'kabum', error: 'Produto não encontrado (404) na KaBuM!.' };
  }

  const nextMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (nextMatch) {
    try {
      const nextJson = JSON.parse(nextMatch[1]);
      const rawProd = nextJson?.props?.pageProps?.product || nextJson?.props?.pageProps?.initialProductData;
      const prod = typeof rawProd === 'string' ? JSON.parse(rawProd) : rawProd;
      if (prod && (prod.title || prod.name)) {
        const inStock = Boolean(prod.available);
        const pricePix = parseBRL(
          prod.prices?.priceWithDiscount ??
          prod.priceWithDiscount ??
          prod.prices?.price ??
          prod.price
        );
        const priceCard = parseBRL(
          prod.prices?.price ??
          prod.price ??
          pricePix
        );
        const oldPrice = parseBRL(prod.prices?.oldPrice ?? prod.oldPrice);
        const imageUrl =
          prod.thumbnail ||
          prod.photos?.g?.[0] ||
          prod.photos?.m?.[0] ||
          prod.images?.[0] ||
          (Array.isArray(prod.medias) ? prod.medias[0] : null) ||
          '';

        const installmentText = prod.maxInstallment ||
          (priceCard ? `Até 10x de R$ ${(priceCard / 10).toFixed(2).replace('.', ',')} s/ juros` : '');

        return {
          ok: true,
          store: 'kabum',
          url: finalUrl,
          title: decodeHtmlEntities(prod.title || prod.name),
          pricePix: inStock ? pricePix : null,
          priceCard: inStock ? (priceCard || pricePix) : null,
          oldPrice,
          installmentText,
          inStock,
          seller: prod.sellerName || 'KaBuM!',
          imageUrl
        };
      }
    } catch {
      // Fallback para JSON-LD abaixo
    }
  }

  return parseGenericHtmlProduct('kabum', finalUrl, html);
}

export async function searchKabum(query, options = {}) {
  const category = options.category || 'gpu';
  const catCfg = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS.outros;
  const normQ = normalizeText(query);
  const prefix = catCfg.searchPrefix && !normQ.includes(catCfg.searchPrefix.split(' ')[0])
    ? `${catCfg.searchPrefix} `
    : '';
  const slug = normalizeText(`${prefix}${query}`)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return { ok: true, store: 'kabum', items: [] };

  const searchUrl = `https://www.kabum.com.br/busca/${encodeURIComponent(slug)}?page_number=1&page_size=40`;
  const { status, html } = await politeFetch(searchUrl);

  if (isAntibotResponse(status, html)) {
    return { ok: false, blockedByAntibot: true, store: 'kabum', items: [] };
  }

  const nextMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextMatch) return { ok: true, store: 'kabum', items: [] };

  const nextJson = JSON.parse(nextMatch[1]);
  const rawData = nextJson?.props?.pageProps?.data;
  const parsed = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
  const catalogItems = parsed?.catalogServer?.data || [];

  const results = [];
  for (const item of catalogItems) {
    if (!item?.available) continue;
    const title = decodeHtmlEntities(item.name || item.title || '');
    const pricePix = parseBRL(item.priceWithDiscount ?? item.price);
    const priceCard = parseBRL(item.price ?? pricePix);
    if (!pricePix) continue;

    if (!passesHardwareFilter(title, pricePix, { query, ...options })) {
      continue;
    }

    const friendly = item.friendlyName ? `/${item.friendlyName}` : '';
    results.push({
      store: 'kabum',
      externalId: `kabum-${item.code}`,
      title,
      url: `https://www.kabum.com.br/produto/${item.code}${friendly}`,
      pricePix,
      priceCard: priceCard || pricePix,
      installmentText: item.maxInstallment || '',
      inStock: true,
      seller: item.sellerName || 'KaBuM!',
      imageUrl: item.thumbnail || item.image || ''
    });
  }

  results.sort((a, b) => a.pricePix - b.pricePix);
  return { ok: true, store: 'kabum', items: results };
}

// ============================================================================
// 2. AMAZON BRASIL (Produto Individual + Busca)
// ============================================================================

function extractAmazonPriceFromChunk(chunk) {
  // 1. aok-offscreen ou a-offscreen preenchido
  const offscreens = [
    ...chunk.matchAll(/<span[^>]*class="[^"]*\b(?:a-offscreen|aok-offscreen)\b[^"]*"[^>]*>\s*(R\$\s*[\d.,]+)[^<]*<\/span>/gi)
  ].map(m => parseBRL(m[1])).filter(Boolean);

  // 2. a-price-whole + a-price-fraction (estrutura 2026 quando a-offscreen vem vazio)
  const wholeMatches = [
    ...chunk.matchAll(/<span class="a-price-whole">([\d.]+)(?:<span[^>]*>[^<]*<\/span>)?<\/span>\s*<span class="a-price-fraction">(\d{2})<\/span>/gi)
  ].map(m => parseBRL(`${m[1]},${m[2]}`)).filter(Boolean);

  return [...offscreens, ...wholeMatches];
}

export async function scrapeAmazonProduct(url) {
  const { status, finalUrl, html } = await politeFetch(url);
  if (isAntibotResponse(status, html)) {
    return {
      ok: false,
      blockedByAntibot: true,
      store: 'amazon',
      error: 'A Amazon solicitou verificação de CAPTCHA. Use a Extensão Companion ou aguarde.'
    };
  }
  if (status === 404) {
    return { ok: false, store: 'amazon', error: 'Produto não encontrado (404) na Amazon.' };
  }

  const titleRaw =
    (html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/i) || [])[1] ||
    (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] ||
    '';
  const title = decodeHtmlEntities(titleRaw.replace(/:\s*Amazon\.com\.br.*$/i, ''));

  // Bloco principal do preço (evita pegar produtos patrocinados do rodapé!)
  const mainBlock =
    (html.match(/id="centerCol"[\s\S]{0,35000}/i) || [])[0] ||
    (html.match(/id="ppd"[\s\S]{0,35000}/i) || [])[0] ||
    html.slice(0, 40000);

  const corePriceArea =
    (mainBlock.match(/id="corePriceDisplay_desktop_feature_div"[\s\S]{0,6000}/i) || [])[0] ||
    (mainBlock.match(/id="apex_desktop"[\s\S]{0,8000}/i) || [])[0] ||
    '';

  const primaryPrices = extractAmazonPriceFromChunk(corePriceArea);
  let pricePix = primaryPrices[0] || null;

  // Preço total no cartão (quando a Amazon dá desconto no Pix e exibe total-price-value / ck_total_price_ww)
  const cardMatch =
    mainBlock.match(/(?:total-price-value|ck_total_price_ww|one_time_payment)[\s\S]{0,450}/i)?.[0] || '';
  const cardPrices = extractAmazonPriceFromChunk(cardMatch);
  let priceCard = cardPrices[0] || pricePix;

  if (pricePix && priceCard && priceCard < pricePix) {
    // Garante que pricePix seja o menor valor à vista e priceCard o parcelado
    const tmp = pricePix;
    pricePix = priceCard;
    priceCard = tmp;
  }

  const unavailableText = /N[aã]o dispon[ií]vel|Indispon[ií]vel no momento|Currently unavailable/i.test(
    (mainBlock.match(/id="availability"[\s\S]{0,800}/i) || [])[0] || ''
  );
  const inStock = Boolean(pricePix) && !unavailableText;

  const installmentMatch = mainBlock.match(/em at[eé]\s*\d+x\s*(?:de\s*R\$\s*[\d.,]+\s*)?(?:sem juros|com juros)?/i);
  const installmentText = installmentMatch ? decodeHtmlEntities(installmentMatch[0]) : '';

  let imageUrl = '';
  const landingTag = (html.match(/id="landingImage"[^>]{0,1200}/i) || [])[0] || '';
  const hiRes = (landingTag.match(/data-old-hires="([^"]+)"/i) || [])[1];
  const dynRaw = (landingTag.match(/data-a-dynamic-image="([^"]+)"/i) || [])[1];
  if (hiRes) {
    imageUrl = decodeHtmlEntities(hiRes);
  } else if (dynRaw) {
    try {
      const dynObj = JSON.parse(decodeHtmlEntities(dynRaw));
      imageUrl = Object.keys(dynObj)[0] || '';
    } catch {
      imageUrl = '';
    }
  }
  if (!imageUrl) {
    imageUrl = (landingTag.match(/src="([^"]+)"/i) || [])[1] || '';
  }

  if (!title && !pricePix) {
    return {
      ok: false,
      store: 'amazon',
      error: 'Não foi possível extrair os dados desta página da Amazon.'
    };
  }

  return {
    ok: true,
    store: 'amazon',
    url: finalUrl,
    title: title || 'Produto Amazon',
    pricePix: inStock ? pricePix : null,
    priceCard: inStock ? (priceCard || pricePix) : null,
    oldPrice: null,
    installmentText,
    inStock,
    seller: 'Amazon BR',
    imageUrl
  };
}

export async function searchAmazon(query, options = {}) {
  const category = options.category || 'gpu';
  const catCfg = CATEGORY_DEFAULTS[category] || CATEGORY_DEFAULTS.outros;
  const normQ = normalizeText(query);
  const prefix = catCfg.searchPrefix && !normQ.includes(catCfg.searchPrefix.split(' ')[0])
    ? `${catCfg.searchPrefix} `
    : '';
  const fullQuery = `${prefix}${query}`.trim();

  const searchUrl = `https://www.amazon.com.br/s?k=${encodeURIComponent(fullQuery)}`;
  const { status, html } = await politeFetch(searchUrl);

  if (isAntibotResponse(status, html)) {
    return { ok: false, blockedByAntibot: true, store: 'amazon', items: [] };
  }

  const parts = html.split(/data-component-type="s-search-result"/i).slice(1);
  const results = [];

  for (const rawPart of parts.slice(0, 28)) {
    // Pega o cabeçalho imediatamente anterior ou atributos do próprio card
    const chunk = rawPart.slice(0, 12000);
    // Ignora patrocinados óbvios sem relação se não passarem no filtro
    const asinMatch = chunk.match(/\/dp\/([A-Z0-9]{10})/i);
    if (!asinMatch) continue;
    const asin = asinMatch[1];

    // Título em h2
    const h2Block = (chunk.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || [])[1] || '';
    const titleText = decodeHtmlEntities(h2Block.replace(/<[^>]+>/g, ' '));
    if (!titleText) continue;

    const extractedPrices = extractAmazonPriceFromChunk(chunk);
    if (!extractedPrices.length) continue;

    // Na vitrine da Amazon, o primeiro preço é o preço principal (PIX ou à vista)
    const pricePix = extractedPrices[0];
    // Se houver um segundo preço ligeiramente maior (ex: R$ 1.935 PIX e R$ 2.150 cartão), captura;
    // evita confundir o valor da parcela mensal (ex: R$ 179,16) com o preço total!
    const higherPrices = extractedPrices.filter(p => p >= pricePix && p <= pricePix * 1.35);
    const priceCard = higherPrices.length > 1 ? higherPrices[1] : pricePix;

    if (!passesHardwareFilter(titleText, pricePix, { query, ...options })) {
      continue;
    }

    const img = (chunk.match(/<img[^>]+class="[^"]*s-image[^"]*"[^>]+src="([^"]+)"/i) || [])[1] || '';

    // Evita duplicatas do mesmo ASIN
    if (results.some(r => r.externalId === `amz-${asin}`)) continue;

    results.push({
      store: 'amazon',
      externalId: `amz-${asin}`,
      title: titleText,
      url: `https://www.amazon.com.br/dp/${asin}`,
      pricePix,
      priceCard,
      installmentText: '',
      inStock: true,
      seller: 'Amazon BR',
      imageUrl: img
    });
  }

  results.sort((a, b) => a.pricePix - b.pricePix);
  return { ok: true, store: 'amazon', items: results };
}

// ============================================================================
// 3. COLETOR PADRÃO / JSON-LD (Pichau, Terabyte, Mercado Livre e Outras Lojas)
// ============================================================================

export function parseGenericHtmlProduct(store, finalUrl, html) {
  let title = '';
  let pricePix = null;
  let priceCard = null;
  let inStock = true;
  let imageUrl = '';

  // 1. Tenta JSON-LD schema.org/Product
  const ldBlocks = [...html.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldBlocks) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const candidates = Array.isArray(parsed)
        ? parsed
        : parsed['@graph']
          ? parsed['@graph']
          : [parsed];

      for (const node of candidates) {
        const type = String(node?.['@type'] || '');
        if (type.includes('Product')) {
          title = title || decodeHtmlEntities(node.name || '');
          if (Array.isArray(node.image)) imageUrl = imageUrl || node.image[0];
          else if (typeof node.image === 'string') imageUrl = imageUrl || node.image;
          else if (node.image?.url) imageUrl = imageUrl || node.image.url;

          const offers = Array.isArray(node.offers) ? node.offers[0] : (node.offers?.offers?.[0] || node.offers);
          if (offers) {
            const p = parseBRL(offers.lowPrice ?? offers.price);
            if (p) pricePix = pricePix || p;
            const avail = String(offers.availability || '');
            if (avail && /OutOfStock|SoldOut|Discontinued/i.test(avail)) {
              inStock = false;
            }
          }
        }
      }
    } catch {
      // ignora bloco JSON-LD malformado
    }
  }

  // 2. Meta tags OpenGraph
  if (!title) {
    const ogTitle = (html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i) || [])[1] ||
                    (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
    title = decodeHtmlEntities(ogTitle);
  }
  if (!imageUrl) {
    imageUrl = (html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || [])[1] || '';
  }
  if (!pricePix) {
    const metaPrice =
      (html.match(/<meta[^>]+property="product:price:amount"[^>]+content="([^"]+)"/i) || [])[1] ||
      (html.match(/<meta[^>]+itemprop="price"[^>]+content="([^"]+)"/i) || [])[1];
    if (metaPrice) pricePix = parseBRL(metaPrice);
  }

  // 3. Padrões específicos caso o HTML tenha carregado
  if (store === 'mercadolivre' && !pricePix) {
    const mlMeta = (html.match(/<meta[^>]+itemprop="price"[^>]+content="([\d.]+)"/i) || [])[1];
    if (mlMeta) pricePix = parseBRL(Number(mlMeta));
  }

  if (!title && !pricePix) {
    return {
      ok: false,
      store,
      error: 'Não foi possível ler o preço diretamente desta página. Use a Extensão Companion no navegador.'
    };
  }

  return {
    ok: true,
    store,
    url: finalUrl,
    title: title || 'Produto Monitorado',
    pricePix: inStock ? pricePix : null,
    priceCard: inStock ? (priceCard || pricePix) : null,
    oldPrice: null,
    installmentText: '',
    inStock: inStock && Boolean(pricePix),
    seller: STORE_META[store]?.name || store,
    imageUrl
  };
}

export async function scrapeProductByUrl(url) {
  const store = detectStore(url);
  try {
    if (store === 'kabum') return await scrapeKabumProduct(url);
    if (store === 'amazon') return await scrapeAmazonProduct(url);

    const { status, finalUrl, html } = await politeFetch(url);
    if (isAntibotResponse(status, html)) {
      return {
        ok: false,
        blockedByAntibot: true,
        store,
        error: `${STORE_META[store]?.name || 'A loja'} usa proteção anti-bot contra consultas em background. Ative a Extensão Companion inclusa para monitorar pelo seu navegador.`
      };
    }
    if (status === 404) {
      return { ok: false, store, error: 'Página do produto retornou 404 (não encontrada).' };
    }
    return parseGenericHtmlProduct(store, finalUrl, html);
  } catch (err) {
    return {
      ok: false,
      store,
      error: `Falha de conexão ao consultar loja: ${err.message}`
    };
  }
}

export async function runRadarSearch(query, options = {}) {
  const [kabumRes, amazonRes] = await Promise.allSettled([
    searchKabum(query, options),
    searchAmazon(query, options)
  ]);

  const combined = [];
  const storeStates = {};

  if (kabumRes.status === 'fulfilled') {
    storeStates.kabum = kabumRes.value.ok ? 'ok' : (kabumRes.value.blockedByAntibot ? 'antibot' : 'error');
    combined.push(...(kabumRes.value.items || []));
  } else {
    storeStates.kabum = 'error';
  }

  if (amazonRes.status === 'fulfilled') {
    storeStates.amazon = amazonRes.value.ok ? 'ok' : (amazonRes.value.blockedByAntibot ? 'antibot' : 'error');
    combined.push(...(amazonRes.value.items || []));
  } else {
    storeStates.amazon = 'error';
  }

  combined.sort((a, b) => a.pricePix - b.pricePix);
  return {
    items: combined,
    storeStates
  };
}
