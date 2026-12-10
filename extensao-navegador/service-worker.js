// Service Worker Manifest V3 — Radar Hardware BR
// Sem estado em variáveis globais (usa chrome.storage.local) e apenas async/await.

const API_BASE = 'http://localhost:3847';
const ALARM_NAME = 'radar-hardware-browser-sync';

async function getSettings() {
  const stored = await chrome.storage.local.get({
    autoBrowserSync: true,
    syncIntervalMinutes: 10
  });
  return stored;
}

async function setupAlarm() {
  const settings = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  if (settings.autoBrowserSync) {
    await chrome.alarms.create(ALARM_NAME, {
      delayInMinutes: 1,
      periodInMinutes: Math.max(3, Number(settings.syncIntervalMinutes) || 10)
    });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await setupAlarm();
});

chrome.runtime.onStartup.addListener(async () => {
  await setupAlarm();
});

async function apiRequest(endpoint, options = {}) {
  try {
    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err.message };
  }
}

// Sincroniza no máximo 1 produto pendente por ciclo (Pichau / Terabyte / ML) em aba normal em segundo plano.
// Se a loja exibir qualquer verificação humana/CAPTCHA, NÃO interage nem tenta resolver — apenas avisa o servidor.
async function syncOnePendingStoreProduct() {
  const settings = await getSettings();
  if (!settings.autoBrowserSync) return;

  const lockData = await chrome.storage.local.get({ syncBusyUntil: 0 });
  if (Date.now() < lockData.syncBusyUntil) return;

  const pendingRes = await apiRequest('/api/extension/pending');
  if (!pendingRes.ok || !pendingRes.data?.item) return;

  const targetItem = pendingRes.data.item;
  await chrome.storage.local.set({ syncBusyUntil: Date.now() + 35000 });

  let createdTabId = null;
  try {
    // Verifica primeiro se o usuário já está com essa URL aberta em alguma aba
    const allTabs = await chrome.tabs.query({});
    const existingTab = allTabs.find(t => t.url && t.url.split('?')[0] === targetItem.url.split('?')[0]);

    let tabId = existingTab?.id || null;
    if (!tabId) {
      const created = await chrome.tabs.create({ url: targetItem.url, active: false });
      createdTabId = created.id;
      tabId = created.id;

      // Aguarda carregamento normal da página (até 12s)
      await new Promise((resolve) => {
        const timeout = setTimeout(() => {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }, 12000);

        function listener(updatedId, info) {
          if (updatedId === tabId && info.status === 'complete') {
            clearTimeout(timeout);
            chrome.tabs.onUpdated.removeListener(listener);
            // Pequena margem para hidratação normal de React/Next da loja
            setTimeout(resolve, 1800);
          }
        }
        chrome.tabs.onUpdated.addListener(listener);
      });
    }

    const extracted = await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_PRODUCT_DATA' });
    if (extracted?.humanVerificationRequired) {
      await apiRequest('/api/extension/report', {
        method: 'POST',
        body: JSON.stringify({
          itemId: targetItem.id,
          url: targetItem.url,
          humanVerificationRequired: true
        })
      });
    } else if (extracted?.ok) {
      await apiRequest('/api/extension/report', {
        method: 'POST',
        body: JSON.stringify({
          itemId: targetItem.id,
          ...extracted.product
        })
      });
    }
  } catch {
    // Silencioso caso a aba seja fechada pelo usuário durante a leitura
  } finally {
    if (createdTabId !== null) {
      try {
        await chrome.tabs.remove(createdTabId);
      } catch {
        // aba já fechada
      }
    }
    await chrome.storage.local.set({ syncBusyUntil: 0 });
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await syncOnePendingStoreProduct();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (message?.type === 'CHECK_SERVER_STATUS') {
        const res = await apiRequest('/api/health');
        sendResponse(res);
        return;
      }

      if (message?.type === 'ADD_MONITORED_ITEM') {
        const res = await apiRequest('/api/items', {
          method: 'POST',
          body: JSON.stringify(message.payload)
        });
        if (res.ok) {
          await chrome.action.setBadgeText({ text: 'OK' });
          await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
        }
        sendResponse(res);
        return;
      }

      if (message?.type === 'PASSIVE_PRICE_REPORT') {
        const res = await apiRequest('/api/extension/passive-report', {
          method: 'POST',
          body: JSON.stringify(message.payload)
        });
        sendResponse(res);
        return;
      }

      if (message?.type === 'UPDATE_EXTENSION_SETTINGS') {
        await chrome.storage.local.set(message.settings || {});
        await setupAlarm();
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'SYNC_PENDING_NOW') {
        await syncOnePendingStoreProduct();
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'Comando desconhecido' });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});
