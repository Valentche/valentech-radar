// Servidor Local Radar Hardware BR — HTTP + REST API + SSE + Agendador + Ponte Extensão
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  db,
  getSettings,
  updateSettings,
  getAllItems,
  getItemById,
  getItemHistory,
  getAllRadars,
  getRadarById,
  getRecentAlerts,
  insertAlert
} from './db.mjs';

import {
  STORE_META,
  CATEGORY_DEFAULTS,
  detectStore,
  scrapeProductByUrl,
  runRadarSearch
} from './scrapers.mjs';

import { sendWindowsAlert } from './notifier.mjs';
import { ensureAssets } from './generate-assets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const EXTENSION_DIR = path.join(ROOT_DIR, 'extensao-navegador');
const PORT = Number(process.env.PORT || 3847);

ensureAssets();

const sseClients = new Set();
let isCheckingAll = false;
let schedulerTimer = null;
let nextCheckAt = null;
let lastExtensionPingAt = null;

function formatBRL(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return Number(val).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function broadcastEvent(event, payload = {}) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

function openUrlInDefaultBrowser(targetUrl) {
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return;
  spawn('cmd.exe', ['/c', 'start', '', targetUrl.replace(/&/g, '^&')], {
    windowsHide: true,
    stdio: 'ignore'
  });
}

async function dispatchUserNotification({ alertRow, urgent = false }) {
  const settings = getSettings();
  const playSound =
    settings.soundMode === 'all' ||
    (settings.soundMode === 'target_only' && urgent);

  broadcastEvent('alert', { alert: alertRow, urgent });

  if (urgent && settings.autoOpenDealOnTarget && alertRow.url) {
    openUrlInDefaultBrowser(alertRow.url);
  }

  await sendWindowsAlert({
    headline: alertRow.title,
    body: alertRow.message,
    url: alertRow.url || `http://localhost:${PORT}`,
    dashboardUrl: `http://localhost:${PORT}`,
    urgent,
    enableToast: settings.windowsToastEnabled,
    playSound
  });
}

// Avalia preço novo de uma peça monitorada, grava histórico SQLite e dispara alertas se necessário
export async function evaluateAndRecordItemPrice(item, snapshot) {
  const nowIso = new Date().toISOString();
  const previousPix = item.current_pix;
  const wasInStock = Boolean(item.in_stock);

  const inStock = Boolean(snapshot.inStock) && snapshot.pricePix !== null && snapshot.pricePix > 0;
  const newPix = inStock ? Number(snapshot.pricePix) : null;
  const newCard = inStock ? Number(snapshot.priceCard || snapshot.pricePix) : null;

  let lowestPix = item.lowest_pix;
  let highestPix = item.highest_pix;
  if (newPix !== null) {
    lowestPix = lowestPix === null ? newPix : Math.min(lowestPix, newPix);
    highestPix = highestPix === null ? newPix : Math.max(highestPix, newPix);
  }

  const finalTitle = snapshot.title && snapshot.title !== 'Produto Monitorado'
    ? snapshot.title
    : item.title;
  const finalImage = snapshot.imageUrl || item.image_url || '';
  const finalInstallment = snapshot.installmentText || item.installment_text || '';

  // Verifica se devemos gravar novo ponto no gráfico (sempre grava se mudou preço/estoque ou após 15 min)
  const lastHist = db.prepare(`
    SELECT price_pix, in_stock, recorded_at
    FROM price_history
    WHERE item_id = ?
    ORDER BY id DESC
    LIMIT 1
  `).get(item.id);

  let shouldRecordHistory = !lastHist;
  if (lastHist) {
    const prevTime = new Date(lastHist.recorded_at + (lastHist.recorded_at.endsWith('Z') ? '' : 'Z')).getTime();
    const minutesSince = (Date.now() - prevTime) / 60000;
    if (
      lastHist.price_pix !== newPix ||
      Boolean(lastHist.in_stock) !== inStock ||
      minutesSince >= 15
    ) {
      shouldRecordHistory = true;
    }
  }

  if (shouldRecordHistory) {
    db.prepare(`
      INSERT INTO price_history (item_id, price_pix, price_card, in_stock, recorded_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(item.id, newPix, newCard, inStock ? 1 : 0, nowIso);
  }

  let newLastNotified = item.last_notified_pix;
  let triggeredAlert = null;
  let urgentAlert = false;
  const storeName = STORE_META[item.store]?.name || item.store;

  if (inStock && newPix !== null) {
    const hitTarget = item.target_price !== null && item.target_price > 0 && newPix <= item.target_price;
    const isLowerThanLastAlert = item.last_notified_pix === null || newPix < item.last_notified_pix - 0.5;

    if (hitTarget && isLowerThanLastAlert) {
      urgentAlert = true;
      newLastNotified = newPix;
      const diffTarget = item.target_price - newPix;
      triggeredAlert = insertAlert({
        kind: 'target_hit',
        sourceType: 'item',
        sourceId: item.id,
        store: item.store,
        title: `🎯 META BATIDA na ${storeName}: ${formatBRL(newPix)}!`,
        message: `${finalTitle.slice(0, 95)} caiu para ${formatBRL(newPix)} no PIX (${diffTarget > 0 ? `${formatBRL(diffTarget)} abaixo da sua meta` : 'exatamente na sua meta'})!`,
        url: item.url,
        pricePix: newPix,
        previousPix,
        targetPrice: item.target_price
      });
    } else if (
      Boolean(item.notify_any_drop) &&
      previousPix !== null &&
      newPix < previousPix &&
      isLowerThanLastAlert
    ) {
      const dropPct = ((previousPix - newPix) / previousPix) * 100;
      const minPct = Number(item.min_drop_percent) || 3;
      if (dropPct >= minPct) {
        newLastNotified = newPix;
        triggeredAlert = insertAlert({
          kind: 'price_drop',
          sourceType: 'item',
          sourceId: item.id,
          store: item.store,
          title: `📉 Preço Caiu -${dropPct.toFixed(1)}% na ${storeName}: ${formatBRL(newPix)}`,
          message: `${finalTitle.slice(0, 95)} baixou de ${formatBRL(previousPix)} para ${formatBRL(newPix)} no PIX!`,
          url: item.url,
          pricePix: newPix,
          previousPix,
          targetPrice: item.target_price
        });
      }
    } else if (!wasInStock && previousPix === null && item.last_checked_at !== null) {
      // Voltou ao estoque (se tiver meta, avisa se estiver até 12% acima da meta; sem meta, avisa sempre)
      const closeEnough = !item.target_price || newPix <= item.target_price * 1.12;
      if (closeEnough && isLowerThanLastAlert) {
        newLastNotified = newPix;
        triggeredAlert = insertAlert({
          kind: 'back_in_stock',
          sourceType: 'item',
          sourceId: item.id,
          store: item.store,
          title: `🔄 Voltou ao Estoque na ${storeName}: ${formatBRL(newPix)}`,
          message: `${finalTitle.slice(0, 95)} voltou a ficar disponível por ${formatBRL(newPix)} no PIX.`,
          url: item.url,
          pricePix: newPix,
          previousPix: null,
          targetPrice: item.target_price
        });
      }
    }
  }

  db.prepare(`
    UPDATE items
    SET title = ?,
        image_url = ?,
        current_pix = ?,
        current_card = ?,
        lowest_pix = ?,
        highest_pix = ?,
        last_notified_pix = ?,
        installment_text = ?,
        in_stock = ?,
        sync_status = 'ok',
        status_message = ?,
        last_checked_at = ?
    WHERE id = ?
  `).run(
    finalTitle,
    finalImage,
    newPix,
    newCard,
    lowestPix,
    highestPix,
    newLastNotified,
    finalInstallment,
    inStock ? 1 : 0,
    inStock ? 'Atualizado com sucesso' : 'Sem estoque no momento',
    nowIso,
    item.id
  );

  if (triggeredAlert) {
    await dispatchUserNotification({ alertRow: triggeredAlert, urgent: urgentAlert });
  }

  return getItemById(item.id);
}

export async function checkSingleItem(itemId) {
  const item = getItemById(itemId);
  if (!item) return null;

  const scraped = await scrapeProductByUrl(item.url);
  if (scraped.ok) {
    const updated = await evaluateAndRecordItemPrice(item, scraped);
    broadcastEvent('item_updated', { item: updated });
    return updated;
  }

  const nowIso = new Date().toISOString();
  const syncStatus = scraped.blockedByAntibot ? 'browser_sync_needed' : 'error';
  db.prepare(`
    UPDATE items
    SET sync_status = ?,
        status_message = ?,
        last_checked_at = COALESCE(last_checked_at, ?)
    WHERE id = ?
  `).run(syncStatus, scraped.error || 'Erro ao consultar loja', nowIso, item.id);

  const updated = getItemById(item.id);
  broadcastEvent('item_updated', { item: updated });
  return updated;
}

export async function checkSingleRadar(radarId) {
  const radar = getRadarById(radarId);
  if (!radar) return null;

  const nowIso = new Date().toISOString();
  const searchRes = await runRadarSearch(radar.query, {
    category: radar.category,
    minPrice: radar.min_price,
    excludeKeywords: radar.exclude_keywords
  });

  const offers = searchRes.items.slice(0, 16);

  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM radar_offers WHERE radar_id = ?`).run(radar.id);
    const ins = db.prepare(`
      INSERT INTO radar_offers (radar_id, external_id, store, title, url, price_pix, price_card, installment_text, image_url, seller, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const o of offers) {
      ins.run(
        radar.id,
        o.externalId,
        o.store,
        o.title,
        o.url,
        o.pricePix,
        o.priceCard,
        o.installmentText || '',
        o.imageUrl || '',
        o.seller || '',
        nowIso
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const best = offers[0] || null;
  let newLastNotified = radar.last_notified_pix;
  let triggeredAlert = null;

  if (
    best &&
    radar.target_price !== null &&
    radar.target_price > 0 &&
    best.pricePix <= radar.target_price &&
    (radar.last_notified_pix === null || best.pricePix < radar.last_notified_pix - 0.5)
  ) {
    newLastNotified = best.pricePix;
    const storeName = STORE_META[best.store]?.name || best.store;
    triggeredAlert = insertAlert({
      kind: 'radar_hit',
      sourceType: 'radar',
      sourceId: radar.id,
      store: best.store,
      title: `🔥 RADAR "${radar.query.toUpperCase()}" BATEU META: ${formatBRL(best.pricePix)}!`,
      message: `${best.title.slice(0, 95)} na ${storeName} por ${formatBRL(best.pricePix)} no PIX (meta era ${formatBRL(radar.target_price)})!`,
      url: best.url,
      pricePix: best.pricePix,
      previousPix: radar.best_pix,
      targetPrice: radar.target_price
    });
  }

  db.prepare(`
    UPDATE radars
    SET best_pix = ?,
        best_title = ?,
        best_url = ?,
        best_store = ?,
        last_notified_pix = ?,
        last_checked_at = ?
    WHERE id = ?
  `).run(
    best ? best.pricePix : null,
    best ? best.title : '',
    best ? best.url : '',
    best ? best.store : '',
    newLastNotified,
    nowIso,
    radar.id
  );

  if (triggeredAlert) {
    await dispatchUserNotification({ alertRow: triggeredAlert, urgent: true });
  }

  broadcastEvent('state_refresh', {});
  return getAllRadars().find(r => r.id === radar.id);
}

export async function runFullMonitorCycle() {
  if (isCheckingAll) return;
  isCheckingAll = true;
  broadcastEvent('checking_status', { isChecking: true });

  try {
    const activeItems = getAllItems().filter(i => i.active);
    for (const item of activeItems) {
      // Para lojas com sincronização via extensão que já estão marcadas como browser_sync_needed,
      // evita martelar 403 desnecessariamente a cada ciclo curto; a extensão atualiza pelo navegador
      if (item.sync_status === 'browser_sync_needed' && ['pichau', 'terabyte', 'mercadolivre'].includes(item.store)) {
        continue;
      }
      await checkSingleItem(item.id);
      await new Promise(r => setTimeout(r, 550));
    }

    const activeRadars = db.prepare(`SELECT id FROM radars WHERE active = 1`).all();
    for (const r of activeRadars) {
      await checkSingleRadar(r.id);
      await new Promise(res => setTimeout(res, 650));
    }
  } finally {
    isCheckingAll = false;
    scheduleNextCycle();
    broadcastEvent('checking_status', { isChecking: false, nextCheckAt });
    broadcastEvent('state_refresh', {});
  }
}

function scheduleNextCycle() {
  if (schedulerTimer) clearTimeout(schedulerTimer);
  const { checkIntervalMinutes } = getSettings();
  const ms = checkIntervalMinutes * 60 * 1000;
  nextCheckAt = new Date(Date.now() + ms).toISOString();
  schedulerTimer = setTimeout(() => {
    runFullMonitorCycle().catch(err => console.error('Erro no ciclo de monitoramento:', err));
  }, ms);
}

// Helpers HTTP
function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav'
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = parsedUrl.pathname;

    // Stream SSE tempo real para o painel web
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*'
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ nextCheckAt, isChecking: isCheckingAll })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // Health check (também usado pelo popup da extensão)
    if (req.method === 'GET' && pathname === '/api/health') {
      lastExtensionPingAt = new Date().toISOString();
      broadcastEvent('extension_ping', { lastExtensionPingAt });
      sendJson(res, 200, {
        ok: true,
        isChecking: isCheckingAll,
        nextCheckAt,
        lastExtensionPingAt,
        extensionPath: EXTENSION_DIR
      });
      return;
    }

    // Estado consolidado para o painel web
    if (req.method === 'GET' && pathname === '/api/state') {
      sendJson(res, 200, {
        ok: true,
        items: getAllItems(),
        radars: getAllRadars(),
        alerts: getRecentAlerts(60),
        settings: getSettings(),
        storeMeta: STORE_META,
        categories: CATEGORY_DEFAULTS,
        extensionPath: EXTENSION_DIR,
        lastExtensionPingAt,
        isChecking: isCheckingAll,
        nextCheckAt
      });
      return;
    }

    // Adicionar ou atualizar peça monitorada por URL
    if (req.method === 'POST' && pathname === '/api/items') {
      const body = await readBody(req);
      const rawUrl = String(body.url || '').trim();
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
        sendJson(res, 400, { ok: false, error: 'Informe um link válido (começando com https://).' });
        return;
      }

      const cleanUrl = rawUrl.split('#')[0];
      const store = detectStore(cleanUrl);
      const category = body.category || 'gpu';
      const targetPrice = body.targetPrice !== null && body.targetPrice !== undefined && body.targetPrice !== ''
        ? Number(body.targetPrice)
        : null;
      const notifyAnyDrop = body.notifyAnyDrop !== undefined ? (body.notifyAnyDrop ? 1 : 0) : 1;
      const minDropPercent = body.minDropPercent !== undefined ? Number(body.minDropPercent) : 3.0;
      const initialTitle = String(body.title || '').trim() || `Peça ${STORE_META[store]?.name || store}`;

      const existing = db.prepare(`SELECT * FROM items WHERE url = ?`).get(cleanUrl);
      let itemId;

      if (existing) {
        db.prepare(`
          UPDATE items
          SET category = COALESCE(?, category),
              target_price = COALESCE(?, target_price),
              active = 1
          WHERE id = ?
        `).run(category, targetPrice, existing.id);
        itemId = existing.id;
      } else {
        const info = db.prepare(`
          INSERT INTO items (title, url, store, category, target_price, notify_any_drop, min_drop_percent, sync_status)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
        `).run(initialTitle, cleanUrl, store, category, targetPrice, notifyAnyDrop, minDropPercent);
        itemId = Number(info.lastInsertRowid);
      }

      let finalItem;
      if (body.initialSnapshot && body.initialSnapshot.pricePix) {
        finalItem = await evaluateAndRecordItemPrice(getItemById(itemId), body.initialSnapshot);
      } else {
        finalItem = await checkSingleItem(itemId);
      }

      broadcastEvent('state_refresh', {});
      sendJson(res, 200, { ok: true, item: finalItem });
      return;
    }

    // Editar/remover/checar/histórico de peça individual
    const itemMatch = pathname.match(/^\/api\/items\/(\d+)(?:\/(check|history))?$/);
    if (itemMatch) {
      const itemId = Number(itemMatch[1]);
      const action = itemMatch[2];
      const item = getItemById(itemId);
      if (!item) {
        sendJson(res, 404, { ok: false, error: 'Peça não encontrada.' });
        return;
      }

      if (req.method === 'GET' && action === 'history') {
        sendJson(res, 200, { ok: true, item, history: getItemHistory(itemId, 150) });
        return;
      }

      if (req.method === 'POST' && action === 'check') {
        const updated = await checkSingleItem(itemId);
        sendJson(res, 200, { ok: true, item: updated });
        return;
      }

      if (req.method === 'PATCH' && !action) {
        const body = await readBody(req);
        const targetPrice = body.targetPrice === '' || body.targetPrice === null
          ? null
          : (body.targetPrice !== undefined ? Number(body.targetPrice) : item.target_price);
        const category = body.category ?? item.category;
        const title = body.title?.trim() || item.title;
        const notifyAnyDrop = body.notifyAnyDrop !== undefined ? (body.notifyAnyDrop ? 1 : 0) : item.notify_any_drop;
        const minDropPercent = body.minDropPercent !== undefined ? Number(body.minDropPercent) : item.min_drop_percent;
        const active = body.active !== undefined ? (body.active ? 1 : 0) : item.active;

        // Se o usuário aumentou a meta acima do last_notified_pix, reseta last_notified_pix para permitir novo alerta
        const resetNotified = targetPrice !== item.target_price ? null : item.last_notified_pix;

        db.prepare(`
          UPDATE items
          SET title = ?,
              category = ?,
              target_price = ?,
              notify_any_drop = ?,
              min_drop_percent = ?,
              active = ?,
              last_notified_pix = ?
          WHERE id = ?
        `).run(title, category, targetPrice, notifyAnyDrop, minDropPercent, active, resetNotified, itemId);

        const updated = getItemById(itemId);
        broadcastEvent('state_refresh', {});
        sendJson(res, 200, { ok: true, item: updated });
        return;
      }

      if (req.method === 'DELETE' && !action) {
        db.prepare(`DELETE FROM items WHERE id = ?`).run(itemId);
        broadcastEvent('state_refresh', {});
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // Criar Radar de Modelo (busca automática)
    if (req.method === 'POST' && pathname === '/api/radars') {
      const body = await readBody(req);
      const query = String(body.query || '').trim();
      if (query.length < 2) {
        sendJson(res, 400, { ok: false, error: 'Informe o nome ou modelo da peça (ex: RX 7600, 16GB DDR5).' });
        return;
      }
      const category = body.category || 'gpu';
      const targetPrice = body.targetPrice !== '' && body.targetPrice !== null && body.targetPrice !== undefined
        ? Number(body.targetPrice)
        : null;
      const minPrice = body.minPrice !== '' && body.minPrice !== null && body.minPrice !== undefined
        ? Number(body.minPrice)
        : null;
      const excludeKeywords = String(body.excludeKeywords || '').trim();

      const info = db.prepare(`
        INSERT INTO radars (query, category, target_price, min_price, exclude_keywords)
        VALUES (?, ?, ?, ?, ?)
      `).run(query, category, targetPrice, minPrice, excludeKeywords);

      const radarId = Number(info.lastInsertRowid);
      const updatedRadar = await checkSingleRadar(radarId);
      sendJson(res, 200, { ok: true, radar: updatedRadar });
      return;
    }

    const radarMatch = pathname.match(/^\/api\/radars\/(\d+)(?:\/(check))?$/);
    if (radarMatch) {
      const radarId = Number(radarMatch[1]);
      const action = radarMatch[2];
      const radar = getRadarById(radarId);
      if (!radar) {
        sendJson(res, 404, { ok: false, error: 'Radar não encontrado.' });
        return;
      }

      if (req.method === 'POST' && action === 'check') {
        const updated = await checkSingleRadar(radarId);
        sendJson(res, 200, { ok: true, radar: updated });
        return;
      }

      if (req.method === 'PATCH' && !action) {
        const body = await readBody(req);
        const query = body.query?.trim() || radar.query;
        const category = body.category ?? radar.category;
        const targetPrice = body.targetPrice === '' || body.targetPrice === null
          ? null
          : (body.targetPrice !== undefined ? Number(body.targetPrice) : radar.target_price);
        const minPrice = body.minPrice === '' || body.minPrice === null
          ? null
          : (body.minPrice !== undefined ? Number(body.minPrice) : radar.min_price);
        const excludeKeywords = body.excludeKeywords !== undefined ? String(body.excludeKeywords).trim() : radar.exclude_keywords;
        const active = body.active !== undefined ? (body.active ? 1 : 0) : radar.active;

        db.prepare(`
          UPDATE radars
          SET query = ?, category = ?, target_price = ?, min_price = ?, exclude_keywords = ?, active = ?, last_notified_pix = NULL
          WHERE id = ?
        `).run(query, category, targetPrice, minPrice, excludeKeywords, active, radarId);

        const updated = await checkSingleRadar(radarId);
        sendJson(res, 200, { ok: true, radar: updated });
        return;
      }

      if (req.method === 'DELETE' && !action) {
        db.prepare(`DELETE FROM radars WHERE id = ?`).run(radarId);
        broadcastEvent('state_refresh', {});
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // Checar tudo agora
    if (req.method === 'POST' && pathname === '/api/check-all') {
      runFullMonitorCycle().catch(err => console.error(err));
      sendJson(res, 200, { ok: true, started: true });
      return;
    }

    // Configurações
    if (req.method === 'PATCH' && pathname === '/api/settings') {
      const body = await readBody(req);
      const updated = updateSettings(body);
      scheduleNextCycle();
      broadcastEvent('state_refresh', {});
      sendJson(res, 200, { ok: true, settings: updated, nextCheckAt });
      return;
    }

    // Teste imediato de Notificação do Windows + Alarme Sonoro
    if (req.method === 'POST' && pathname === '/api/test-alert') {
      const body = await readBody(req);
      const urgent = body.urgent !== false;
      const alertRow = insertAlert({
        kind: 'test',
        sourceType: 'system',
        store: 'kabum',
        title: urgent
          ? '🔥 TESTE DE META BATIDA — Valentech Radar!'
          : '📉 Teste de Queda de Preço — Valentech Radar',
        message: 'Notificação do Windows + Alarme Sonoro funcionando! Você não vai perder a próxima promoção.',
        url: `http://localhost:${PORT}`,
        pricePix: 1899.90
      });
      await dispatchUserNotification({ alertRow, urgent });
      sendJson(res, 200, { ok: true, alert: alertRow });
      return;
    }

    // Marcar alertas como lidos / limpar alertas
    if (req.method === 'POST' && pathname === '/api/alerts/clear') {
      db.prepare(`DELETE FROM alerts`).run();
      broadcastEvent('state_refresh', {});
      sendJson(res, 200, { ok: true });
      return;
    }

    // Ponte com a Extensão Companion do Navegador
    if (req.method === 'GET' && pathname === '/api/extension/pending') {
      lastExtensionPingAt = new Date().toISOString();
      broadcastEvent('extension_ping', { lastExtensionPingAt });

      const { checkIntervalMinutes } = getSettings();
      const cutoffIso = new Date(Date.now() - checkIntervalMinutes * 60 * 1000).toISOString();

      const pendingItem = db.prepare(`
        SELECT * FROM items
        WHERE active = 1
          AND (store IN ('pichau', 'terabyte', 'mercadolivre') OR sync_status = 'browser_sync_needed')
          AND (last_checked_at IS NULL OR last_checked_at < ?)
        ORDER BY last_checked_at ASC NULLS FIRST
        LIMIT 1
      `).get(cutoffIso);

      sendJson(res, 200, { ok: true, item: pendingItem || null });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/extension/report') {
      lastExtensionPingAt = new Date().toISOString();
      const body = await readBody(req);
      const item = body.itemId ? getItemById(body.itemId) : null;
      if (!item) {
        sendJson(res, 404, { ok: false, error: 'Item não encontrado' });
        return;
      }
      if (body.humanVerificationRequired) {
        db.prepare(`
          UPDATE items
          SET sync_status = 'human_verification_required',
              status_message = 'A loja solicitou verificação humana no navegador. Abra o link normalmente quando quiser.',
              last_checked_at = ?
          WHERE id = ?
        `).run(new Date().toISOString(), item.id);
        broadcastEvent('state_refresh', {});
        sendJson(res, 200, { ok: true });
        return;
      }

      const updated = await evaluateAndRecordItemPrice(item, body);
      broadcastEvent('state_refresh', {});
      sendJson(res, 200, { ok: true, item: updated });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/extension/passive-report') {
      lastExtensionPingAt = new Date().toISOString();
      const body = await readBody(req);
      const cleanUrl = String(body.url || '').split('#')[0].split('?')[0];
      if (!cleanUrl) {
        sendJson(res, 200, { ok: true, matched: false });
        return;
      }
      const matched = getAllItems().find(i => i.url.split('?')[0] === cleanUrl);
      if (matched && body.pricePix) {
        await evaluateAndRecordItemPrice(matched, body);
        broadcastEvent('state_refresh', {});
        sendJson(res, 200, { ok: true, matched: true });
        return;
      }
      sendJson(res, 200, { ok: true, matched: false });
      return;
    }

    // Servir arquivos WAV para preview de som no navegador
    if (req.method === 'GET' && pathname.startsWith('/sounds/')) {
      const soundName = path.basename(pathname);
      const soundFile = path.join(ROOT_DIR, 'data', 'sounds', soundName);
      if (fs.existsSync(soundFile)) {
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-cache' });
        fs.createReadStream(soundFile).pipe(res);
        return;
      }
    }

    // Servir arquivos estáticos do Painel Web (public/)
    let relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));
    if (!safePath.startsWith(PUBLIC_DIR) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Não encontrado');
      return;
    }

    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(safePath).pipe(res);
  } catch (err) {
    console.error('Erro na requisição:', err);
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  scheduleNextCycle();
  console.log(`\n========================================================`);
  console.log(`⚡ VALENTECH RADAR — ONLINE!`);
  console.log(`📊 Painel Web Local: http://localhost:${PORT}`);
  console.log(`🧩 Pasta da Extensão (5 Lojas): ${EXTENSION_DIR}`);
  console.log(`========================================================\n`);

  if (process.argv.includes('--open')) {
    openUrlInDefaultBrowser(`http://localhost:${PORT}`);
  }
});
