// Content Script — Radar Hardware BR
// Extrai preço PIX e Cartão nas páginas de produto das 5 lojas (KaBuM!, Pichau, Terabyte, Amazon e Mercado Livre).
// Regra estrita: Se houver qualquer tela de CAPTCHA/verificação humana, para imediatamente sem interagir.

function isHumanVerificationPage() {
  const title = document.title || '';
  if (
    title.includes('Just a moment') ||
    title.includes('Attention Required') ||
    document.querySelector('.cf-turnstile, #cf-turnstile, [name="cf-turnstile-response"], #challenge-running, form[action*="validateCaptcha"]')
  ) {
    return true;
  }
  const htmlHead = document.head?.innerHTML || '';
  if (htmlHead.includes('suspicious-traffic-frontend') || htmlHead.includes('gz-account-verification')) {
    return true;
  }
  return false;
}

function parseBRL(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (!raw) return null;
  const match = String(raw).match(/R\$\s*([\d.]+,\d{2})/) || String(raw).match(/([\d.]+,\d{2})/);
  const target = match ? match[1] : String(raw).replace(/[^\d.,]/g, '');
  if (!target) return null;
  if (target.includes(',') && target.includes('.')) {
    const v = Number(target.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  if (target.includes(',')) {
    const v = Number(target.replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  const v = Number(target);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function detectStore() {
  const h = location.hostname.toLowerCase();
  if (h.includes('kabum.com.br')) return 'kabum';
  if (h.includes('pichau.com.br')) return 'pichau';
  if (h.includes('terabyteshop.com.br')) return 'terabyte';
  if (h.includes('amazon.com.br')) return 'amazon';
  if (h.includes('mercadolivre.com.br')) return 'mercadolivre';
  return 'outros';
}

function guessCategory(title = '') {
  const t = title.toLowerCase();
  if (/placa de v[ií]deo|rtx\s*\d|gtx\s*\d|radeon\s*rx|geforce|arc\s*a\d|arc\s*b\d/.test(t)) return 'gpu';
  if (/mem[oó]ria|ddr4|ddr5|dimm/.test(t)) return 'ram';
  if (/processador|ryzen|core\s*i[3579]|core\s*ultra/.test(t)) return 'cpu';
  if (/placa[- ]m[aã]e|b550|b650|a520|b760|h610|x670|z790/.test(t)) return 'mobo';
  if (/\bssd\b|nvme|m\.2/.test(t)) return 'ssd';
  if (/\bfonte\b|80\s*plus/.test(t)) return 'psu';
  return 'outros';
}

function extractJsonLdProduct() {
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const s of scripts) {
    try {
      const parsed = JSON.parse(s.textContent);
      const list = Array.isArray(parsed) ? parsed : (parsed['@graph'] || [parsed]);
      for (const node of list) {
        if (String(node?.['@type'] || '').includes('Product')) {
          const offers = Array.isArray(node.offers) ? node.offers[0] : (node.offers?.offers?.[0] || node.offers);
          const price = parseBRL(offers?.lowPrice ?? offers?.price);
          const avail = String(offers?.availability || '');
          const inStock = avail ? !/OutOfStock|SoldOut|Discontinued/i.test(avail) : true;
          const img = Array.isArray(node.image) ? node.image[0] : (node.image?.url || node.image || '');
          return {
            title: node.name || '',
            price,
            inStock,
            imageUrl: typeof img === 'string' ? img : ''
          };
        }
      }
    } catch {
      // ignora
    }
  }
  return null;
}

function extractProductFromDom() {
  if (isHumanVerificationPage()) {
    return { ok: false, humanVerificationRequired: true };
  }

  const store = detectStore();
  const ld = extractJsonLdProduct();
  let title = ld?.title || document.querySelector('h1')?.textContent?.trim() || '';
  let pricePix = ld?.price || null;
  let priceCard = null;
  let inStock = ld ? ld.inStock : true;
  let imageUrl = ld?.imageUrl || document.querySelector('meta[property="og:image"]')?.content || '';
  let installmentText = '';

  const bodyText = document.body?.innerText || '';

  if (store === 'pichau') {
    // Na Pichau: exibe "à vista R$ X.XXX,XX no PIX com 15% desconto" e "R$ X.XXX,XX em até 12x de..."
    const pixMatch = bodyText.match(/(?:à vista|no PIX)[\s\S]{0,65}?R\$\s*([\d.]+,\d{2})/i) ||
                     bodyText.match(/R\$\s*([\d.]+,\d{2})[\s\S]{0,55}?(?:no PIX|à vista)/i);
    const cardMatch = bodyText.match(/R\$\s*([\d.]+,\d{2})\s*em at[eé]\s*(\d+x\s*de\s*R\$\s*[\d.,]+)/i);
    if (pixMatch) pricePix = parseBRL(pixMatch[1]);
    if (cardMatch) {
      priceCard = parseBRL(cardMatch[1]);
      installmentText = `Até ${cardMatch[2]}`;
    }
    if (/produto indispon[ií]vel|esgotado/i.test(bodyText) && !document.querySelector('button[data-cy*="buy"], button:has(svg)')) {
      if (/PRODUTO INDISPON[IÍ]VEL|ESGOTADO/.test(bodyText)) {
        inStock = Boolean(pricePix) && !/ESTE PRODUTO ESTÁ INDISPONÍVEL|PRODUTO ESGOTADO/i.test(bodyText);
      }
    }
  } else if (store === 'terabyte') {
    const valVista = document.querySelector('#valVista, .val-prod.valVista, .p-vista')?.textContent;
    const valParc = document.querySelector('#valParc, .valParc, .p-parc')?.textContent;
    if (valVista) pricePix = parseBRL(valVista) || pricePix;
    if (valParc) priceCard = parseBRL(valParc) || priceCard;
    if (!pricePix) {
      const mPix = bodyText.match(/R\$\s*([\d.]+,\d{2})\s*(?:à vista|no PIX)/i);
      if (mPix) pricePix = parseBRL(mPix[1]);
    }
    if (document.querySelector('#indisponivel, .produto-indisponivel') || /PRODUTO INDISPON[IÍ]VEL|TODOS VENDIDOS/i.test(bodyText)) {
      inStock = false;
    }
  } else if (store === 'mercadolivre') {
    const priceContainer = document.querySelector('.ui-pdp-price__second-line, .ui-pdp-price__main-container');
    if (priceContainer) {
      const fraction = priceContainer.querySelector('.andes-money-amount__fraction')?.textContent?.trim();
      const cents = priceContainer.querySelector('.andes-money-amount__cents')?.textContent?.trim() || '00';
      if (fraction) {
        pricePix = parseBRL(`${fraction},${cents}`);
      }
    }
    const metaPrice = document.querySelector('meta[itemprop="price"]')?.content;
    if (!pricePix && metaPrice) pricePix = parseBRL(Number(metaPrice));
    const subt = document.querySelector('.ui-pdp-price__subtitles')?.textContent?.trim() || '';
    if (subt) installmentText = subt.replace(/\s+/g, ' ').slice(0, 80);
    if (document.querySelector('.ui-pdp-actions__Unavailable, .ui-pdp-paused-message')) {
      inStock = false;
    }
    if (!imageUrl) {
      imageUrl = document.querySelector('.ui-pdp-gallery__figure__image')?.src || '';
    }
  } else if (store === 'kabum') {
    const finalPriceEl = document.querySelector('h4[class*="finalPrice"], [class*="finalPrice"]');
    const regularPriceEl = document.querySelector('b[class*="regularPrice"], [class*="regularPrice"]');
    if (finalPriceEl) pricePix = parseBRL(finalPriceEl.textContent) || pricePix;
    if (regularPriceEl) priceCard = parseBRL(regularPriceEl.textContent) || priceCard;
  } else if (store === 'amazon') {
    const amzTitle = document.querySelector('#productTitle')?.textContent?.trim();
    if (amzTitle) title = amzTitle;
    const core = document.querySelector('#corePriceDisplay_desktop_feature_div, #apex_desktop');
    if (core) {
      const whole = core.querySelector('.priceToPay .a-price-whole')?.textContent?.replace(/[^\d.]/g, '');
      const frac = core.querySelector('.priceToPay .a-price-fraction')?.textContent?.replace(/[^\d]/g, '') || '00';
      if (whole) pricePix = parseBRL(`${whole},${frac}`);
    }
    const totalCard = document.querySelector('#total-price-value .a-offscreen, #ck_total_price_ww .a-offscreen')?.textContent;
    if (totalCard) priceCard = parseBRL(totalCard);
    if (!imageUrl) imageUrl = document.querySelector('#landingImage')?.src || '';
  }

  if (!priceCard && pricePix) priceCard = pricePix;
  if (pricePix && priceCard && priceCard < pricePix) {
    const t = pricePix;
    pricePix = priceCard;
    priceCard = t;
  }

  const isProductPage = Boolean(title) && (
    Boolean(pricePix) ||
    /\/produto\/|\/dp\/|\/gp\/product\/|MLB-?(\d+)|\.p\b/i.test(location.href) ||
    Boolean(ld)
  );

  if (!isProductPage) {
    return { ok: false, notProductPage: true };
  }

  return {
    ok: true,
    product: {
      store,
      url: location.href.split('#')[0],
      title: title.replace(/\s+/g, ' ').trim(),
      category: guessCategory(title),
      pricePix: inStock ? pricePix : null,
      priceCard: inStock ? priceCard : null,
      installmentText,
      inStock: inStock && Boolean(pricePix),
      imageUrl
    }
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'EXTRACT_PRODUCT_DATA') {
    sendResponse(extractProductFromDom());
  }
  return false;
});

// Botão flutuante discreto nas páginas de produto + atualização passiva automática
function initFloatingButton() {
  if (document.getElementById('radar-hw-floating-widget')) return;
  const extracted = extractProductFromDom();
  if (!extracted.ok || !extracted.product?.title) return;

  // Envia reporte passivo caso esta URL já esteja sendo monitorada no painel local
  chrome.runtime.sendMessage({
    type: 'PASSIVE_PRICE_REPORT',
    payload: extracted.product
  });

  requestAnimationFrame(() => {
    const host = document.createElement('div');
    host.id = 'radar-hw-floating-widget';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      .pill {
        position: fixed;
        left: 16px;
        bottom: 16px;
        z-index: 2147483640;
        display: flex;
        align-items: center;
        gap: 8px;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #10b981;
        border-radius: 999px;
        padding: 8px 14px;
        font: 600 12.5px/1.2 system-ui, -apple-system, Segoe UI, sans-serif;
        box-shadow: 0 10px 25px rgba(0,0,0,0.45);
        cursor: pointer;
        transition: transform 0.15s ease, background 0.15s ease;
      }
      .pill:hover {
        background: #1e293b;
        transform: translateY(-1px);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 8px #10b981;
      }
      .price {
        color: #34d399;
        font-weight: 700;
      }
      .close-x {
        margin-left: 4px;
        background: transparent;
        border: 0;
        color: #94a3b8;
        cursor: pointer;
        font-size: 14px;
        padding: 0 2px;
      }
      .close-x:hover { color: #fff; }
    `;

    const btn = document.createElement('div');
    btn.className = 'pill';
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');

    const dot = document.createElement('span');
    dot.className = 'dot';

    const label = document.createElement('span');
    const pixFormatted = extracted.product.pricePix
      ? `R$ ${extracted.product.pricePix.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
      : 'Sem estoque';
    label.textContent = '⚡ Monitorar Peça ';

    const priceSpan = document.createElement('span');
    priceSpan.className = 'price';
    priceSpan.textContent = `(${pixFormatted})`;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'close-x';
    closeBtn.type = 'button';
    closeBtn.title = 'Ocultar botão nesta aba';
    closeBtn.textContent = '×';

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      host.remove();
    });

    btn.addEventListener('click', async () => {
      const fresh = extractProductFromDom();
      const prod = fresh.ok ? fresh.product : extracted.product;
      label.textContent = '⏳ Salvando no Radar... ';
      const res = await chrome.runtime.sendMessage({
        type: 'ADD_MONITORED_ITEM',
        payload: {
          url: prod.url,
          title: prod.title,
          category: prod.category,
          initialSnapshot: prod
        }
      });
      if (res?.ok) {
        label.textContent = '✅ Monitorando no Valentech Radar! ';
      } else {
        label.textContent = '⚠️ Inicie o Valentech Radar no PC ';
      }
    });

    btn.append(dot, label, priceSpan, closeBtn);
    shadow.append(style, btn);
    document.body.appendChild(host);
  });
}

setTimeout(initFloatingButton, 1400);
