// Popup Script — Radar Hardware BR (Manifest V3, sem inline scripts, async/await puro)

let currentExtracted = null;

async function initPopup() {
  const serverBadge = document.getElementById('serverBadge');
  const prodTitle = document.getElementById('prodTitle');
  const prodPrice = document.getElementById('prodPrice');
  const formControls = document.getElementById('formControls');
  const catSelect = document.getElementById('catSelect');
  const targetInput = document.getElementById('targetInput');
  const addBtn = document.getElementById('addBtn');
  const statusMsg = document.getElementById('statusMsg');
  const autoSyncCheck = document.getElementById('autoSyncCheck');
  const openDashboardBtn = document.getElementById('openDashboardBtn');

  const stored = await chrome.storage.local.get({ autoBrowserSync: true });
  autoSyncCheck.checked = Boolean(stored.autoBrowserSync);

  autoSyncCheck.addEventListener('change', async () => {
    await chrome.runtime.sendMessage({
      type: 'UPDATE_EXTENSION_SETTINGS',
      settings: { autoBrowserSync: autoSyncCheck.checked }
    });
  });

  openDashboardBtn.addEventListener('click', async () => {
    await chrome.tabs.create({ url: 'http://localhost:3847' });
  });

  const health = await chrome.runtime.sendMessage({ type: 'CHECK_SERVER_STATUS' });
  if (health?.ok) {
    serverBadge.textContent = '● Servidor Ativo';
    serverBadge.classList.add('online');
  } else {
    serverBadge.textContent = '○ Servidor Offline';
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url && /^https?:\/\//i.test(tab.url)) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_PRODUCT_DATA' });
      if (res?.ok && res.product) {
        currentExtracted = res.product;
        prodTitle.textContent = res.product.title;
        prodPrice.textContent = res.product.pricePix
          ? `R$ ${res.product.pricePix.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} (PIX)`
          : 'Sem estoque no momento';
        catSelect.value = res.product.category || 'gpu';
        if (res.product.pricePix) {
          targetInput.placeholder = `Ex: ${Math.floor(res.product.pricePix * 0.92)}`;
        }
        formControls.hidden = false;
      }
    } catch {
      // Aba não pertence a uma das 5 lojas ou ainda está carregando
    }
  }

  addBtn.addEventListener('click', async () => {
    if (!currentExtracted) return;
    addBtn.disabled = true;
    statusMsg.textContent = 'Salvando no painel local...';

    const targetVal = targetInput.value ? Number(targetInput.value) : null;
    const saveRes = await chrome.runtime.sendMessage({
      type: 'ADD_MONITORED_ITEM',
      payload: {
        url: currentExtracted.url,
        title: currentExtracted.title,
        category: catSelect.value,
        targetPrice: targetVal && targetVal > 0 ? targetVal : null,
        initialSnapshot: currentExtracted
      }
    });

    addBtn.disabled = false;
    if (saveRes?.ok) {
      statusMsg.textContent = '✅ Peça adicionada ao monitoramento!';
    } else {
      statusMsg.textContent = '⚠️ Inicie o programa Valentech Radar primeiro.';
    }
  });
}

document.addEventListener('DOMContentLoaded', initPopup);
