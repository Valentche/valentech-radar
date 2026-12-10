// Frontend Radar Hardware BR — DOM seguro (sem innerHTML não confiável), SVG Chart, SSE Tempo Real,
// <dialog> nativo com fallback closedby e validação :user-invalid sincronizada com ARIA.

const state = {
  items: [],
  radars: [],
  alerts: [],
  settings: {
    checkIntervalMinutes: 10,
    windowsToastEnabled: true,
    soundMode: 'all',
    autoOpenDealOnTarget: false
  },
  storeMeta: {},
  categories: {},
  extensionPath: '',
  lastExtensionPingAt: null,
  isChecking: false,
  nextCheckAt: null,
  activeTab: 'items',
  categoryFilter: 'all',
  searchFilter: ''
};

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL'
});

function formatBRL(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return brlFormatter.format(Number(val));
}

function formatDateTime(iso) {
  if (!iso) return 'Nunca';
  const normalized = iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (typeof v === 'boolean') {
      if (v) node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c) node.append(c);
  }
  return node;
}

function storeBadgeStyle(storeId) {
  const palette = {
    kabum: { bg: '#ff6500', fg: '#ffffff' },
    amazon: { bg: '#ff9900', fg: '#111827' },
    pichau: { bg: '#e51b24', fg: '#ffffff' },
    terabyte: { bg: '#16a34a', fg: '#ffffff' },
    mercadolivre: { bg: '#ffe600', fg: '#111827' },
    outros: { bg: '#6366f1', fg: '#ffffff' }
  };
  return palette[storeId] || palette.outros;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Erro HTTP ${res.status}`);
  }
  return data;
}

// ============================================================================
// 1. FALLBACKS & ACESSIBILIDADE MODERN-WEB-GUIDANCE (<dialog> e :user-invalid)
// ============================================================================

function initDialogEnhancements() {
  const allDialogs = document.querySelectorAll('dialog');

  for (const dialog of allDialogs) {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });
  }

  // Botões de fechar declarativos
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.closeDialog);
      if (target?.open) target.close();
    });
  });

  // Fallback para navegadores sem suporte nativo a <dialog closedby="any">
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.left + rect.width ||
        e.clientY < rect.top ||
        e.clientY > rect.top + rect.height
      );
    };

    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = e.target === dialog && isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && e.target === dialog && isOutside(e, dialog)) {
          dialog.close();
        }
        pressedOutside = false;
      });
    }
  }
}

function initFormValidationSync() {
  const linkError = (field, shown) => {
    const errorId = field.dataset?.error;
    if (!errorId) return;
    const ids = (field.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
    else field.removeAttribute('aria-describedby');
  };

  // Fallback JS caso :user-invalid não exista no navegador
  if (!CSS.supports('selector(:user-invalid)')) {
    const dirty = new WeakMap();
    const updateFallback = (input) => {
      const valid = input.validity.valid;
      input.classList.toggle('user-invalid-fallback', !valid);
      input.setAttribute('aria-invalid', valid ? 'false' : 'true');
      linkError(input, !valid);
    };

    document.querySelectorAll('input, select, textarea').forEach((f) => {
      if (!f.hasAttribute('aria-invalid')) f.setAttribute('aria-invalid', 'false');
    });

    document.addEventListener('input', (e) => {
      if (!e.target.checkValidity) return;
      const st = dirty.get(e.target) || { interacted: false, blurred: false };
      st.interacted = true;
      dirty.set(e.target, st);
      if (st.blurred) updateFallback(e.target);
    });
    document.addEventListener('blur', (e) => {
      if (!e.target.checkValidity) return;
      const st = dirty.get(e.target) || { interacted: false, blurred: false };
      st.blurred = true;
      dirty.set(e.target, st);
      if (st.interacted) updateFallback(e.target);
    }, true);
    document.addEventListener('invalid', (e) => {
      if (!e.target.checkValidity) return;
      dirty.set(e.target, { interacted: true, blurred: true });
      updateFallback(e.target);
    }, true);
    return;
  }

  // Região aria-live única para anúncios acessíveis pós-interação
  const announcer = el('div', { 'aria-live': 'polite', className: 'visually-hidden' });
  document.body.append(announcer);
  let announceTimer = null;
  let announcedField = null;
  const flagged = new WeakSet();
  const announced = new WeakSet();

  const spokenText = (node) => {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
      n.replaceWith(`${n.getAttribute('aria-label')}: `);
    });
    return copy.textContent.replace(/\s+/g, ' ').trim();
  };

  const announceError = (field) => {
    const errEl = document.getElementById(field.dataset.error);
    if (!errEl) return;
    const label = field.labels?.[0] ? `${spokenText(field.labels[0])}: ` : '';
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announcedField = field;
    announceTimer = setTimeout(() => {
      announcer.textContent = label + spokenText(errEl);
    }, 500);
  };

  const syncAria = (field, shouldAnnounce = false) => {
    if (!field.matches?.('input, select, textarea')) return;
    const invalid = field.matches(':user-invalid');
    if (invalid) {
      if (shouldAnnounce && !announced.has(field)) {
        announceError(field);
        announced.add(field);
      }
      field.setAttribute('aria-invalid', 'true');
      linkError(field, true);
      flagged.add(field);
    } else if (flagged.has(field) || field.getAttribute('aria-invalid') !== 'true') {
      field.setAttribute('aria-invalid', 'false');
      linkError(field, false);
      flagged.delete(field);
      announced.delete(field);
      if (announcedField === field) {
        clearTimeout(announceTimer);
        announcer.textContent = '';
      }
    }
  };

  document.querySelectorAll('input, select, textarea').forEach((f) => syncAria(f));
  document.addEventListener('blur', (e) => syncAria(e.target, true), true);
  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute('aria-invalid')) syncAria(e.target);
  });
  document.addEventListener('change', (e) => syncAria(e.target, true), true);
  document.addEventListener('invalid', (e) => {
    announced.add(e.target);
    syncAria(e.target);
  }, true);
  document.addEventListener('reset', (e) => {
    setTimeout(() => [...e.target.elements].forEach((f) => syncAria(f)));
  }, true);
}

// ============================================================================
// 2. RENDERIZAÇÃO DO PAINEL
// ============================================================================

function renderTopStatusAndKpis() {
  const extPill = document.getElementById('extStatusPill');
  if (state.lastExtensionPingAt) {
    extPill.textContent = '🧩 Extensão 5 Lojas: Conectada';
    extPill.classList.add('connected');
  } else {
    extPill.textContent = '🧩 Extensão 5 Lojas: Opcional';
    extPill.classList.remove('connected');
  }

  const checkBtn = document.getElementById('checkAllBtn');
  if (state.isChecking) {
    checkBtn.disabled = true;
    checkBtn.textContent = '⏳ Varrendo Lojas...';
  } else {
    checkBtn.disabled = false;
    checkBtn.textContent = '🔄 Checar Agora';
  }

  const itemHits = state.items.filter(
    (i) => i.in_stock && i.current_pix && i.target_price && i.current_pix <= i.target_price
  ).length;
  const radarHits = state.radars.filter(
    (r) => r.best_pix && r.target_price && r.best_pix <= r.target_price
  ).length;

  document.getElementById('kpiItemsCount').textContent = String(state.items.length);
  document.getElementById('kpiRadarsCount').textContent = String(state.radars.length);
  document.getElementById('kpiTargetsHit').textContent = String(itemHits + radarHits);
  document.getElementById('kpiAlertsCount').textContent = String(state.alerts.length);

  document.getElementById('badgeItems').textContent = String(state.items.length);
  document.getElementById('badgeRadars').textContent = String(state.radars.length);
  document.getElementById('badgeAlerts').textContent = String(state.alerts.length);
}

function updateCountdownPill() {
  const pill = document.getElementById('cycleStatusPill');
  if (state.isChecking) {
    pill.textContent = '⚡ Consultando preços nas lojas...';
    return;
  }
  if (!state.nextCheckAt) {
    pill.textContent = '⏱️ Agendador pronto';
    return;
  }
  const diffSec = Math.max(0, Math.floor((new Date(state.nextCheckAt).getTime() - Date.now()) / 1000));
  const mins = String(Math.floor(diffSec / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  pill.textContent = `⏱️ Próxima checagem: ${mins}:${secs}`;
}

function renderItemsGrid() {
  const grid = document.getElementById('itemsGrid');
  grid.replaceChildren();

  const filtered = state.items.filter((item) => {
    if (state.categoryFilter !== 'all') {
      if (state.categoryFilter === 'mobo') {
        if (!['mobo', 'psu', 'outros'].includes(item.category)) return false;
      } else if (item.category !== state.categoryFilter) {
        return false;
      }
    }
    if (state.searchFilter) {
      const q = state.searchFilter.toLowerCase();
      const storeName = (state.storeMeta[item.store]?.name || item.store).toLowerCase();
      if (!item.title.toLowerCase().includes(q) && !storeName.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    grid.append(
      el('div', { className: 'empty-state' }, [
        el('h3', { textContent: state.items.length ? 'Nenhuma peça neste filtro' : 'Nenhuma peça individual monitorada ainda' }),
        el('p', {
          textContent: 'Cole o link de uma Placa de Vídeo, Memória RAM ou SSD (KaBuM!, Amazon, Pichau, Terabyte ou Mercado Livre) ou promova uma oferta encontrada na aba Radar de Modelos!'
        }),
        el('div', { style: { display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' } }, [
          el('button', {
            type: 'button',
            className: 'btn btn-accent',
            textContent: '+ Adicionar Link de Peça',
            onClick: () => openItemDialog()
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost',
            textContent: '📡 Ir para Radar Automático por Modelo',
            onClick: () => switchTab('radars')
          })
        ])
      ])
    );
    return;
  }

  for (const item of filtered) {
    const hitTarget = Boolean(
      item.in_stock && item.current_pix && item.target_price && item.current_pix <= item.target_price
    );
    const isHistoricalLow = Boolean(
      item.in_stock && item.current_pix && item.lowest_pix && item.current_pix <= item.lowest_pix
    );

    const storeColors = storeBadgeStyle(item.store);
    const storeName = state.storeMeta[item.store]?.name || item.store;
    const catLabel = state.categories[item.category]?.label || item.category.toUpperCase();

    const thumb = item.image_url
      ? el('img', { src: item.image_url, alt: '', className: 'hw-thumb', loading: 'lazy' })
      : el('div', {
          className: 'hw-thumb',
          style: { display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem' },
          textContent: item.category === 'gpu' ? '🎮' : item.category === 'ram' ? '⚡' : '🔧'
        });

    let syncBanner = null;
    if (item.sync_status === 'browser_sync_needed' || item.sync_status === 'human_verification_required') {
      syncBanner = el('div', { className: 'sync-note warn' }, [
        el('span', {
          textContent: `⚠️ ${storeName}: requer Extensão 5 Lojas no navegador para atualizar preço`
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          textContent: 'Ver como ativar',
          onClick: () => switchTab('settings')
        })
      ]);
    } else {
      syncBanner = el('div', { className: 'sync-note' }, [
        el('span', { textContent: `Checado: ${formatDateTime(item.last_checked_at)}` }),
        item.installment_text ? el('span', { textContent: item.installment_text }) : null
      ]);
    }

    const card = el('article', { className: `hw-card${hitTarget ? ' target-hit' : ''}` }, [
      el('div', { className: 'hw-card-top' }, [
        thumb,
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { className: 'hw-badges' }, [
            el('span', {
              className: 'store-tag',
              style: { backgroundColor: storeColors.bg, color: storeColors.fg },
              textContent: storeName
            }),
            el('span', { className: 'cat-tag', textContent: catLabel }),
            hitTarget
              ? el('span', { className: 'goal-badge', textContent: '🎯 META BATIDA!' })
              : (isHistoricalLow ? el('span', { className: 'cat-tag', textContent: '📉 Menor preço' }) : null)
          ]),
          el('h3', { className: 'hw-title', title: item.title, textContent: item.title })
        ])
      ]),

      el('div', { className: 'price-box' }, [
        el('div', {}, [
          el('span', { className: 'price-main-label', textContent: 'À vista no PIX' }),
          el('strong', {
            className: 'price-pix-val',
            textContent: item.in_stock && item.current_pix ? formatBRL(item.current_pix) : (item.sync_status === 'browser_sync_needed' ? 'Aguardando Ext.' : 'Esgotado')
          })
        ]),
        el('div', {}, [
          el('span', { className: 'price-main-label', textContent: 'Cartão / Parcelado' }),
          el('strong', {
            className: 'price-card-val',
            textContent: item.in_stock && item.current_card ? formatBRL(item.current_card) : '—'
          })
        ]),
        el('div', { className: 'price-sub-row' }, [
          el('span', { textContent: `Sua Meta: ${item.target_price ? formatBRL(item.target_price) : 'Qualquer queda'}` }),
          el('span', { textContent: `Menor já visto: ${item.lowest_pix ? formatBRL(item.lowest_pix) : '—'}` })
        ])
      ]),

      syncBanner,

      el('div', { className: 'hw-actions' }, [
        el('a', {
          href: item.url,
          target: '_blank',
          rel: 'noopener noreferrer',
          className: 'btn btn-accent btn-sm btn-buy',
          textContent: '🛒 Abrir na Loja'
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          title: 'Ver Gráfico de Histórico PIX vs Cartão',
          textContent: '📈 Gráfico',
          onClick: () => openHistoryDialog(item.id)
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          title: 'Checar preço agora',
          textContent: '🔄',
          onClick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await api(`/api/items/${item.id}/check`, { method: 'POST' });
              await refreshState();
            } finally {
              btn.disabled = false;
            }
          }
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          title: 'Editar Meta PIX',
          textContent: '✏️',
          onClick: () => openItemDialog(item)
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-danger-ghost btn-sm',
          title: 'Remover monitoramento',
          textContent: '🗑️',
          onClick: async () => {
            await api(`/api/items/${item.id}`, { method: 'DELETE' });
            await refreshState();
          }
        })
      ])
    ]);

    grid.append(card);
  }
}

function renderRadars() {
  const container = document.getElementById('radarsContainer');
  container.replaceChildren();

  if (!state.radars.length) {
    container.append(
      el('div', { className: 'empty-state' }, [
        el('h3', { textContent: 'Nenhum Radar de Modelo ativo' }),
        el('p', {
          textContent: 'Crie um Radar (ex: "RX 7600", "RTX 4060", "16GB DDR5") ou clique em um dos botões rápidos acima! O programa varre KaBuM! e Amazon automaticamente, ignora PCs montados e cabos, e dispara o alarme se bater sua meta.'
        }),
        el('button', {
          type: 'button',
          className: 'btn btn-accent',
          textContent: '+ Criar Meu Primeiro Radar',
          onClick: () => openRadarDialog()
        })
      ])
    );
    return;
  }

  for (const radar of state.radars) {
    const catLabel = state.categories[radar.category]?.label || radar.category.toUpperCase();
    const hitTarget = Boolean(radar.best_pix && radar.target_price && radar.best_pix <= radar.target_price);

    const offersGrid = el('div', { className: 'radar-offers-grid' });
    const offers = radar.offers || [];

    if (!offers.length) {
      offersGrid.append(
        el('p', { className: 'muted-note', textContent: 'Nenhuma peça em estoque passou pelos filtros na última varredura.' })
      );
    } else {
      for (const offer of offers.slice(0, 8)) {
        const sc = storeBadgeStyle(offer.store);
        const sName = state.storeMeta[offer.store]?.name || offer.store;
        const alreadyMonitored = state.items.some((i) => i.url.split('?')[0] === offer.url.split('?')[0]);

        offersGrid.append(
          el('div', { className: 'offer-mini-card' }, [
            el('div', { className: 'offer-mini-top' }, [
              offer.image_url
                ? el('img', { src: offer.image_url, alt: '', className: 'offer-mini-thumb', loading: 'lazy' })
                : null,
              el('div', { style: { flex: '1', minWidth: '0' } }, [
                el('span', {
                  className: 'store-tag',
                  style: { backgroundColor: sc.bg, color: sc.fg },
                  textContent: sName
                }),
                el('p', { className: 'offer-mini-title', title: offer.title, textContent: offer.title })
              ])
            ]),
            el('div', { className: 'offer-mini-bottom' }, [
              el('div', {}, [
                el('strong', { style: { color: 'var(--pix-color)', fontSize: '1.05rem' }, textContent: formatBRL(offer.price_pix) }),
                el('span', {
                  style: { display: 'block', fontSize: '0.72rem', color: 'var(--text-muted)' },
                  textContent: offer.price_card && offer.price_card !== offer.price_pix
                    ? `Cartão: ${formatBRL(offer.price_card)}`
                    : 'no PIX / à vista'
                })
              ]),
              el('div', { style: { display: 'flex', gap: '5px' } }, [
                el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  disabled: alreadyMonitored,
                  title: alreadyMonitored ? 'Já está em Peças Monitoradas' : 'Acompanhar gráfico individual desta peça',
                  textContent: alreadyMonitored ? '✓ Fixada' : '📌 Fixar',
                  onClick: async (e) => {
                    e.currentTarget.disabled = true;
                    await api('/api/items', {
                      method: 'POST',
                      body: JSON.stringify({
                        url: offer.url,
                        title: offer.title,
                        category: radar.category,
                        targetPrice: radar.target_price,
                        initialSnapshot: {
                          title: offer.title,
                          pricePix: offer.price_pix,
                          priceCard: offer.price_card,
                          installmentText: offer.installment_text,
                          imageUrl: offer.image_url,
                          inStock: true
                        }
                      })
                    });
                    await refreshState();
                  }
                }),
                el('a', {
                  href: offer.url,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'btn btn-accent btn-sm',
                  textContent: '🛒 Ver'
                })
              ])
            ])
          ])
        );
      }
    }

    const block = el('article', { className: 'radar-block' }, [
      el('div', { className: 'radar-header' }, [
        el('div', { className: 'radar-title-group' }, [
          el('h3', {}, [
            el('span', { textContent: `📡 "${radar.query}"` }),
            el('span', { className: 'cat-tag', textContent: catLabel }),
            hitTarget ? el('span', { className: 'goal-badge', textContent: '🔥 ABAIXO DA META!' }) : null
          ]),
          el('div', { className: 'radar-meta' }, [
            `Menor preço agora: `,
            el('strong', {
              style: { color: 'var(--pix-color)' },
              textContent: radar.best_pix ? formatBRL(radar.best_pix) : '—'
            }),
            ` • Sua Meta PIX: ${radar.target_price ? formatBRL(radar.target_price) : 'Sem meta fixa'} • Última varredura: ${formatDateTime(radar.last_checked_at)}`
          ])
        ]),
        el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            textContent: '🔄 Varrer Agora',
            onClick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              btn.textContent = '⏳ Buscando...';
              try {
                await api(`/api/radars/${radar.id}/check`, { method: 'POST' });
                await refreshState();
              } finally {
                btn.disabled = false;
                btn.textContent = '🔄 Varrer Agora';
              }
            }
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            textContent: '✏️ Editar Meta',
            onClick: () => openRadarDialog(radar)
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-danger-ghost btn-sm',
            textContent: '🗑️',
            onClick: async () => {
              await api(`/api/radars/${radar.id}`, { method: 'DELETE' });
              await refreshState();
            }
          })
        ])
      ]),
      offersGrid
    ]);

    container.append(block);
  }
}

function renderAlerts() {
  const list = document.getElementById('alertsList');
  list.replaceChildren();

  if (!state.alerts.length) {
    list.append(
      el('div', { className: 'empty-state' }, [
        el('h3', { textContent: 'Nenhum alerta disparado ainda' }),
        el('p', {
          textContent: 'Clique em "🔔 Testar Alerta + Som" no topo da página para testar a notificação nativa do Windows e o volume do alarme!'
        })
      ])
    );
    return;
  }

  for (const a of state.alerts) {
    list.append(
      el('div', { className: 'alert-item' }, [
        el('div', { style: { flex: '1', minWidth: '240px' } }, [
          el('strong', { style: { display: 'block', marginBottom: '3px' }, textContent: a.title }),
          el('span', { style: { fontSize: '0.85rem', color: 'var(--text-muted)' }, textContent: a.message })
        ]),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, [
          el('time', { textContent: formatDateTime(a.created_at) }),
          a.url && !a.url.includes('localhost')
            ? el('a', {
                href: a.url,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'btn btn-accent btn-sm',
                textContent: '🛒 Abrir Oferta'
              })
            : null
        ])
      ])
    );
  }
}

function renderSettings() {
  document.getElementById('intervalInput').value = String(state.settings.checkIntervalMinutes || 10);
  document.getElementById('soundModeSelect').value = state.settings.soundMode || 'all';
  document.getElementById('toastEnabledCheck').checked = Boolean(state.settings.windowsToastEnabled);
  document.getElementById('autoOpenDealCheck').checked = Boolean(state.settings.autoOpenDealOnTarget);
  if (state.extensionPath) {
    document.getElementById('extPathCode').textContent = state.extensionPath;
  }
}

function renderAll() {
  renderTopStatusAndKpis();
  updateCountdownPill();
  renderItemsGrid();
  renderRadars();
  renderAlerts();
  renderSettings();
}

// ============================================================================
// 3. MODAIS (ADICIONAR PEÇA, RADAR E GRÁFICO SVG PIX VS CARTÃO)
// ============================================================================

function openItemDialog(item = null) {
  const dialog = document.getElementById('itemDialog');
  document.getElementById('itemDialogTitle').textContent = item ? 'Editar Peça Monitorada' : 'Monitorar Peça por Link';
  document.getElementById('itemEditId').value = item ? String(item.id) : '';
  const urlInput = document.getElementById('itemUrlInput');
  urlInput.value = item ? item.url : '';
  urlInput.disabled = Boolean(item);
  document.getElementById('itemTitleInput').value = item ? item.title : '';
  document.getElementById('itemCategorySelect').value = item ? item.category : 'gpu';
  document.getElementById('itemTargetInput').value = item?.target_price ? String(item.target_price) : '';
  document.getElementById('itemAnyDropCheck').checked = item ? Boolean(item.notify_any_drop) : true;
  document.getElementById('itemMinDropInput').value = item ? String(item.min_drop_percent || 3) : '3';

  dialog.showModal();
}

function openRadarDialog(radar = null, preset = null) {
  const dialog = document.getElementById('radarDialog');
  document.getElementById('radarDialogTitle').textContent = radar ? 'Editar Radar de Modelo' : 'Radar Automático por Modelo';
  document.getElementById('radarEditId').value = radar ? String(radar.id) : '';
  document.getElementById('radarQueryInput').value = radar ? radar.query : (preset?.query || '');
  document.getElementById('radarCategorySelect').value = radar ? radar.category : (preset?.category || 'gpu');
  document.getElementById('radarTargetInput').value = radar?.target_price ? String(radar.target_price) : '';
  document.getElementById('radarMinPriceInput').value = radar?.min_price ? String(radar.min_price) : '';
  document.getElementById('radarExcludeInput').value = radar ? (radar.exclude_keywords || '') : (preset?.exclude || '');

  dialog.showModal();
}

async function openHistoryDialog(itemId) {
  const dialog = document.getElementById('historyDialog');
  const data = await api(`/api/items/${itemId}/history`);
  const { item, history } = data;

  document.getElementById('historyDialogTitle').textContent = item.title;

  const summaryBar = document.getElementById('historySummaryBar');
  summaryBar.replaceChildren(
    el('span', {}, ['PIX Atual: ', el('strong', { style: { color: 'var(--pix-color)' }, textContent: formatBRL(item.current_pix) })]),
    el('span', {}, ['Menor Histórico: ', el('strong', { textContent: formatBRL(item.lowest_pix) })]),
    el('span', {}, ['Maior Histórico: ', el('strong', { textContent: formatBRL(item.highest_pix) })]),
    el('span', {}, ['Sua Meta: ', el('strong', { textContent: item.target_price ? formatBRL(item.target_price) : 'Não definida' })])
  );

  const chartWrap = document.getElementById('historyChartContainer');
  chartWrap.replaceChildren();

  const validPoints = history.filter((h) => h.price_pix !== null && h.price_pix > 0);
  if (!validPoints.length) {
    chartWrap.append(
      el('p', { className: 'muted-note', textContent: 'Ainda não há pontos de preço em estoque suficientes para desenhar o gráfico.' })
    );
  } else {
    const W = 690;
    const H = 220;
    const padL = 68;
    const padR = 20;
    const padT = 18;
    const padB = 30;

    const allVals = [];
    for (const p of validPoints) {
      allVals.push(p.price_pix);
      if (p.price_card) allVals.push(p.price_card);
    }
    if (item.target_price) allVals.push(item.target_price);

    let minV = Math.min(...allVals) * 0.95;
    let maxV = Math.max(...allVals) * 1.05;
    if (maxV - minV < 20) {
      minV -= 20;
      maxV += 20;
    }

    const xFor = (idx) => {
      if (validPoints.length === 1) return padL + (W - padL - padR) / 2;
      return padL + (idx / (validPoints.length - 1)) * (W - padL - padR);
    };
    const yFor = (val) => padT + (1 - (val - minV) / (maxV - minV)) * (H - padT - padB);

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: '215' });

    // Linhas de grade horizontais
    for (let step = 0; step <= 3; step++) {
      const val = minV + ((maxV - minV) * step) / 3;
      const y = yFor(val);
      svg.append(
        svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#334155', 'stroke-opacity': '0.35', 'stroke-width': '1' }),
        svgEl('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', fill: '#94a3b8', 'font-size': '11' }, [
          document.createTextNode(`R$ ${Math.round(val).toLocaleString('pt-BR')}`)
        ])
      );
    }

    // Linha horizontal da Meta PIX
    if (item.target_price) {
      const ty = yFor(item.target_price);
      svg.append(
        svgEl('line', {
          x1: padL,
          y1: ty,
          x2: W - padR,
          y2: ty,
          stroke: '#f59e0b',
          'stroke-width': '2',
          'stroke-dasharray': '6 4'
        })
      );
    }

    // Linha Preço Cartão
    if (validPoints.length > 1) {
      const cardPts = validPoints.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.price_card || p.price_pix).toFixed(1)}`).join(' ');
      svg.append(
        svgEl('polyline', {
          fill: 'none',
          stroke: '#38bdf8',
          'stroke-width': '2',
          'stroke-dasharray': '4 3',
          points: cardPts
        })
      );

      const pixPts = validPoints.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.price_pix).toFixed(1)}`).join(' ');
      svg.append(
        svgEl('polyline', {
          fill: 'none',
          stroke: '#10b981',
          'stroke-width': '3',
          points: pixPts
        })
      );
    }

    // Pontos individuais
    validPoints.forEach((p, i) => {
      const cx = xFor(i);
      const cy = yFor(p.price_pix);
      const circle = svgEl('circle', { cx, cy, r: '4.5', fill: '#10b981', stroke: '#0b1120', 'stroke-width': '1.5' });
      const titleNode = svgEl('title', {}, [
        document.createTextNode(`${formatDateTime(p.recorded_at)} — PIX: ${formatBRL(p.price_pix)} | Cartão: ${formatBRL(p.price_card)}`)
      ]);
      circle.append(titleNode);
      svg.append(circle);
    });

    chartWrap.append(svg);
  }

  const tbody = document.getElementById('historyTableBody');
  tbody.replaceChildren();
  for (const row of [...history].reverse()) {
    tbody.append(
      el('tr', {}, [
        el('td', { textContent: formatDateTime(row.recorded_at) }),
        el('td', { style: { fontWeight: '700', color: 'var(--pix-color)' }, textContent: row.in_stock ? formatBRL(row.price_pix) : '—' }),
        el('td', { textContent: row.in_stock ? formatBRL(row.price_card) : '—' }),
        el('td', { textContent: row.in_stock ? '✅ Em estoque' : '❌ Esgotado' })
      ])
    );
  }

  dialog.showModal();
}

// ============================================================================
// 4. EVENTOS DE INTERFACE & STREAM SSE TEMPO REAL
// ============================================================================

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.getElementById('panelItems').hidden = tabName !== 'items';
  document.getElementById('panelRadars').hidden = tabName !== 'radars';
  document.getElementById('panelAlerts').hidden = tabName !== 'alerts';
  document.getElementById('panelSettings').hidden = tabName !== 'settings';
}

async function refreshState() {
  const data = await api('/api/state');
  Object.assign(state, data);
  renderAll();
}

function connectLiveEvents() {
  const es = new EventSource('/api/events');

  es.addEventListener('checking_status', (ev) => {
    const payload = JSON.parse(ev.data);
    state.isChecking = Boolean(payload.isChecking);
    if (payload.nextCheckAt) state.nextCheckAt = payload.nextCheckAt;
    renderTopStatusAndKpis();
    updateCountdownPill();
  });

  es.addEventListener('extension_ping', (ev) => {
    const payload = JSON.parse(ev.data);
    state.lastExtensionPingAt = payload.lastExtensionPingAt;
    renderTopStatusAndKpis();
  });

  es.addEventListener('state_refresh', () => {
    refreshState().catch(console.error);
  });

  es.addEventListener('item_updated', () => {
    refreshState().catch(console.error);
  });

  es.addEventListener('alert', (ev) => {
    const { alert } = JSON.parse(ev.data);
    refreshState().catch(console.error);
    if (alert) {
      const banner = document.getElementById('livePromoBanner');
      document.getElementById('livePromoTitle').textContent = alert.title;
      document.getElementById('livePromoBody').textContent = alert.message;
      const link = document.getElementById('livePromoLink');
      if (alert.url && !alert.url.includes('localhost')) {
        link.href = alert.url;
        link.hidden = false;
      } else {
        link.hidden = true;
      }
      banner.hidden = false;
    }
  });
}

async function initApp() {
  initDialogEnhancements();
  initFormValidationSync();

  // Navegação de abas
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Filtros de categoria
  document.querySelectorAll('[data-cat-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.categoryFilter = chip.dataset.catFilter;
      document.querySelectorAll('[data-cat-filter]').forEach((c) => c.classList.toggle('active', c === chip));
      renderItemsGrid();
    });
  });

  document.getElementById('searchItemsInput').addEventListener('input', (e) => {
    state.searchFilter = e.target.value.trim();
    renderItemsGrid();
  });

  // Botões principais
  document.getElementById('openAddItemBtn').addEventListener('click', () => openItemDialog());
  document.getElementById('openAddRadarBtn').addEventListener('click', () => openRadarDialog());

  document.getElementById('checkAllBtn').addEventListener('click', async () => {
    await api('/api/check-all', { method: 'POST' });
  });

  document.getElementById('testAlertBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api('/api/test-alert', { method: 'POST', body: JSON.stringify({ urgent: true }) });
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('dismissPromoBtn').addEventListener('click', () => {
    document.getElementById('livePromoBanner').hidden = true;
  });

  document.getElementById('clearAlertsBtn').addEventListener('click', async () => {
    await api('/api/alerts/clear', { method: 'POST' });
    await refreshState();
  });

  // Presets rápidos de Radar
  document.querySelectorAll('[data-preset-query]').forEach((chip) => {
    chip.addEventListener('click', () => {
      openRadarDialog(null, {
        query: chip.dataset.presetQuery,
        category: chip.dataset.presetCat,
        exclude: chip.dataset.presetExclude || ''
      });
    });
  });

  // Salvar Peça (Adicionar ou Editar)
  document.getElementById('itemForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('itemEditId').value;
    const submitBtn = document.getElementById('itemSubmitBtn');
    submitBtn.disabled = true;
    const prevLabel = submitBtn.textContent;
    submitBtn.textContent = '⏳ Consultando loja...';

    try {
      const payload = {
        url: document.getElementById('itemUrlInput').value.trim(),
        title: document.getElementById('itemTitleInput').value.trim(),
        category: document.getElementById('itemCategorySelect').value,
        targetPrice: document.getElementById('itemTargetInput').value,
        notifyAnyDrop: document.getElementById('itemAnyDropCheck').checked,
        minDropPercent: Number(document.getElementById('itemMinDropInput').value) || 3
      };

      if (editId) {
        await api(`/api/items/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/api/items', { method: 'POST', body: JSON.stringify(payload) });
      }

      document.getElementById('itemDialog').close();
      await refreshState();
    } catch (err) {
      alert(err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel;
    }
  });

  // Salvar Radar (Adicionar ou Editar)
  document.getElementById('radarForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('radarEditId').value;
    const submitBtn = document.getElementById('radarSubmitBtn');
    submitBtn.disabled = true;
    const prevLabel = submitBtn.textContent;
    submitBtn.textContent = '⏳ Varrendo KaBuM! e Amazon...';

    try {
      const payload = {
        query: document.getElementById('radarQueryInput').value.trim(),
        category: document.getElementById('radarCategorySelect').value,
        targetPrice: document.getElementById('radarTargetInput').value,
        minPrice: document.getElementById('radarMinPriceInput').value,
        excludeKeywords: document.getElementById('radarExcludeInput').value.trim()
      };

      if (editId) {
        await api(`/api/radars/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/api/radars', { method: 'POST', body: JSON.stringify(payload) });
      }

      document.getElementById('radarDialog').close();
      switchTab('radars');
      await refreshState();
    } catch (err) {
      alert(err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel;
    }
  });

  // Configurações & Preview de Sons
  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        checkIntervalMinutes: Number(document.getElementById('intervalInput').value),
        soundMode: document.getElementById('soundModeSelect').value,
        windowsToastEnabled: document.getElementById('toastEnabledCheck').checked,
        autoOpenDealOnTarget: document.getElementById('autoOpenDealCheck').checked
      })
    });
    const msg = document.getElementById('settingsSavedMsg');
    msg.textContent = '✅ Configurações salvas com sucesso!';
    setTimeout(() => { msg.textContent = ''; }, 3500);
    await refreshState();
  });

  document.getElementById('testUrgentSoundBtn').addEventListener('click', () => {
    new Audio('/sounds/alert-target.wav').play();
  });

  document.getElementById('testDropSoundBtn').addEventListener('click', () => {
    new Audio('/sounds/alert-drop.wav').play();
  });

  document.getElementById('copyExtPathBtn').addEventListener('click', async (e) => {
    if (!state.extensionPath) return;
    await navigator.clipboard.writeText(state.extensionPath);
    const btn = e.currentTarget;
    btn.textContent = '✅ Copiado!';
    setTimeout(() => { btn.textContent = '📋 Copiar Caminho'; }, 2200);
  });

  await refreshState();
  connectLiveEvents();
  setInterval(updateCountdownPill, 1000);
}

initApp();
