# ⚡ Valentech Radar

Monitor local de preços de **Placas de Vídeo (GPU), Memória RAM, Processadores, SSDs e Hardware** no Brasil, com **comparação PIX vs. Cartão**, **histórico em gráfico SVG**, **radar automático por modelo**, **Notificações Nativas do Windows 10/11** e **Alarme Sonoro**.

Zero dependências externas (`0 pacotes npm`): construído inteiramente sobre APIs nativas do **Node.js 22.5+ / 24+** (`node:sqlite`, `node:http`, `fetch`, `node:zlib`) + **WinRT Toast Notifications** do Windows.

---

## ✨ Principais Recursos

- **🎯 Monitoramento por Link Direto:** Acompanhe páginas específicas de produtos, defina sua **Meta no PIX (R$)** e visualize o gráfico histórico de **Preço PIX vs. Preço Cartão/Parcelado**.
- **📡 Radar Automático por Modelo:** Busque automaticamente por termos como `RX 7600`, `RTX 4060` ou `16GB DDR5`. Possui **filtro inteligente anti-pegadinha** (ignora PCs Gamer montados, notebooks, cabos riser, suportes de GPU, caixas vazias e sucatas).
- **🔔 Alerta Nativo do Windows + Som WAV + Modo Sniper:**
  - Notificação clicável na Central de Ações do Windows com botão direto **`Comprar / Ver Oferta`**.
  - Dois perfis sonoros WAV gerados automaticamente via síntese PCM (`alert-drop.wav` para quedas e `alert-target.wav` para meta batida).
  - **Modo Sniper ⚡:** opção para abrir a aba da oferta sozinho no navegador no exato segundo em que o preço atingir sua meta.
- **🧩 Arquitetura Híbrida para as 5 Lojas:**
  - **KaBuM!** e **Amazon Brasil:** consultadas 100% direto em segundo plano pelo servidor local.
  - **Pichau**, **Terabyteshop** e **Mercado Livre:** sincronizadas de forma limpa pela **Extensão Companion Manifest V3** inclusa (`extensao-navegador/`), que também adiciona o botão flutuante **`⚡ Monitorar Peça`** nas páginas das 5 lojas.

```mermaid
flowchart LR
    subgraph Navegador["Navegador (Chrome / Edge / Brave)"]
      UI["Painel Web Local (localhost:3847)"]
      EXT["Extensão Companion MV3 (Pichau, Terabyte, ML)"]
    end

    subgraph PC["Servidor Local Node.js"]
      API["API REST + Stream SSE"]
      SCR["Coletores Diretos (KaBuM! & Amazon)"]
      DB[("SQLite Nativo (data/monitor.db)")]
      WIN["Notificador Windows Toast + WAV"]
    end

    UI <-->|"Tempo real (SSE / REST)"| API
    EXT -->|"Captura 1-clique & Sync DOM"| API
    API --> SCR
    API <--> DB
    API --> WIN
```

---

## 🚀 Como Usar

### Pré-requisitos
- **Windows 10 ou 11**
- **Node.js 22.5 ou superior** (recomendado Node.js 24+)

### Inicialização Rápida
1. **Com janela de status:** dê dois cliques em `Iniciar Monitor.bat`.
2. **Invisível em segundo plano (sem janela de terminal):** dê dois cliques em `Iniciar em Segundo Plano.vbs`.
   - *Dica:* coloque um atalho de `Iniciar em Segundo Plano.vbs` na pasta `Win + R` → `shell:startup` para iniciar junto com o Windows!
3. **Via terminal:**
   ```bash
   npm start
   ```
4. Acesse o painel em **`http://localhost:3847`**.

### Ativando a Extensão das 5 Lojas (Opcional — para Pichau, Terabyte e Mercado Livre)
1. No painel web, abra a aba **`🧩 Extensão 5 Lojas & Ajustes`** e clique em **📋 Copiar Caminho**.
2. No seu navegador (Chrome, Edge, Brave), acesse `chrome://extensions` (ou `edge://extensions`).
3. Ative a chave **Modo do desenvolvedor** (canto superior).
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `extensao-navegador`.

---

## 🛠️ Como Personalizar Lojas, Filtros, Categorias e Sons

Quer adicionar novas lojas (ex: Magalu, GK Infostore, Patoloco, Guerra Digital), mudar quais lojas o Radar vasculha, ajustar os filtros de palavras negativas ou trocar o som do alarme?

👉 **[Leia o Guia Completo de Personalização (`docs/PERSONALIZACAO.md`)](docs/PERSONALIZACAO.md)**

---

## 📁 Estrutura do Projeto

```text
valentech-radar/
├── docs/
│   └── PERSONALIZACAO.md      # Guia passo a passo para alterar lojas, filtros, sons e porta
├── extensao-navegador/        # Extensão Manifest V3 (Chrome/Edge/Brave)
│   ├── manifest.json          # Permissões restritas às lojas e localhost:3847
│   ├── service-worker.js      # Agendador chrome.alarms de sincronização
│   ├── content.js             # Extrator DOM PIX/Cartão + botão flutuante nas lojas
│   ├── popup.html / popup.js  # Popup rápido de captura na barra do navegador
│   └── icons/                 # Ícones PNG gerados (16x16, 48x48, 128x128)
├── public/                    # Frontend do Painel Web Local
│   ├── index.html             # Interface com <dialog> nativos e abas
│   ├── styles.css             # Tema claro/escuro adaptativo
│   └── app.js                 # Lógica de estado, SSE e gráficos SVG
├── src/
│   ├── server.mjs             # Servidor HTTP, API REST, SSE e agendador de ciclos
│   ├── scrapers.mjs           # Coletores de preço, Radar de busca e filtros anti-pegadinha
│   ├── db.mjs                 # Schema e queries SQLite (node:sqlite)
│   ├── notifier.mjs           # Disparo de Toast Nativo do Windows + áudio WAV
│   └── generate-assets.mjs    # Gerador zero-dependência de ícones PNG e áudios WAV
├── Iniciar Monitor.bat        # Iniciador rápido com janela no Windows
└── Iniciar em Segundo Plano.vbs # Iniciador silencioso em background
```
