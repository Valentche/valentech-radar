// Banco de dados SQLite nativo (Node 24 node:sqlite) para histórico de preços, radares e alertas.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'monitor.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE,
    store TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'gpu',
    image_url TEXT DEFAULT '',
    target_price REAL DEFAULT NULL,
    notify_any_drop INTEGER NOT NULL DEFAULT 1,
    min_drop_percent REAL NOT NULL DEFAULT 3.0,
    current_pix REAL DEFAULT NULL,
    current_card REAL DEFAULT NULL,
    lowest_pix REAL DEFAULT NULL,
    highest_pix REAL DEFAULT NULL,
    last_notified_pix REAL DEFAULT NULL,
    installment_text TEXT DEFAULT '',
    in_stock INTEGER NOT NULL DEFAULT 1,
    sync_status TEXT NOT NULL DEFAULT 'pending',
    status_message TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    last_checked_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    price_pix REAL,
    price_card REAL,
    in_stock INTEGER NOT NULL DEFAULT 1,
    recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_history_item ON price_history(item_id, recorded_at);

  CREATE TABLE IF NOT EXISTS radars (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'gpu',
    target_price REAL DEFAULT NULL,
    min_price REAL DEFAULT NULL,
    exclude_keywords TEXT DEFAULT '',
    best_pix REAL DEFAULT NULL,
    best_title TEXT DEFAULT '',
    best_url TEXT DEFAULT '',
    best_store TEXT DEFAULT '',
    last_notified_pix REAL DEFAULT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    last_checked_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS radar_offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    radar_id INTEGER NOT NULL REFERENCES radars(id) ON DELETE CASCADE,
    external_id TEXT NOT NULL,
    store TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    price_pix REAL NOT NULL,
    price_card REAL,
    installment_text TEXT DEFAULT '',
    image_url TEXT DEFAULT '',
    seller TEXT DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(radar_id, external_id)
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL, -- 'target_hit' | 'price_drop' | 'radar_hit' | 'back_in_stock' | 'test'
    source_type TEXT NOT NULL, -- 'item' | 'radar' | 'system'
    source_id INTEGER DEFAULT NULL,
    store TEXT DEFAULT '',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    url TEXT DEFAULT '',
    price_pix REAL DEFAULT NULL,
    previous_pix REAL DEFAULT NULL,
    target_price REAL DEFAULT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const DEFAULT_SETTINGS = {
  checkIntervalMinutes: '10',
  windowsToastEnabled: 'true',
  soundMode: 'all', // 'all' | 'target_only' | 'mute'
  autoOpenDealOnTarget: 'false'
};

const insertSettingStmt = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  insertSettingStmt.run(k, v);
}

export function getSettings() {
  const rows = db.prepare(`SELECT key, value FROM settings`).all();
  const map = { ...DEFAULT_SETTINGS };
  for (const r of rows) map[r.key] = r.value;
  return {
    checkIntervalMinutes: Math.max(2, Number(map.checkIntervalMinutes) || 10),
    windowsToastEnabled: map.windowsToastEnabled === 'true',
    soundMode: map.soundMode || 'all',
    autoOpenDealOnTarget: map.autoOpenDealOnTarget === 'true'
  };
}

export function updateSettings(partial = {}) {
  const upsert = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  if (partial.checkIntervalMinutes !== undefined) {
    const mins = Math.max(2, Math.min(360, Number(partial.checkIntervalMinutes) || 10));
    upsert.run('checkIntervalMinutes', String(mins));
  }
  if (partial.windowsToastEnabled !== undefined) {
    upsert.run('windowsToastEnabled', String(Boolean(partial.windowsToastEnabled)));
  }
  if (partial.soundMode !== undefined) {
    upsert.run('soundMode', String(partial.soundMode));
  }
  if (partial.autoOpenDealOnTarget !== undefined) {
    upsert.run('autoOpenDealOnTarget', String(Boolean(partial.autoOpenDealOnTarget)));
  }
  return getSettings();
}

export function getAllItems() {
  return db.prepare(`SELECT * FROM items ORDER BY active DESC, created_at DESC`).all();
}

export function getItemById(id) {
  return db.prepare(`SELECT * FROM items WHERE id = ?`).get(Number(id));
}

export function getItemHistory(itemId, limit = 120) {
  const rows = db.prepare(`
    SELECT id, price_pix, price_card, in_stock, recorded_at
    FROM price_history
    WHERE item_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(Number(itemId), Number(limit));
  return rows.reverse();
}

export function getAllRadars() {
  const radars = db.prepare(`SELECT * FROM radars ORDER BY active DESC, created_at DESC`).all();
  const offerStmt = db.prepare(`
    SELECT * FROM radar_offers
    WHERE radar_id = ?
    ORDER BY price_pix ASC
    LIMIT 12
  `);
  return radars.map(r => ({
    ...r,
    offers: offerStmt.all(r.id)
  }));
}

export function getRadarById(id) {
  return db.prepare(`SELECT * FROM radars WHERE id = ?`).get(Number(id));
}

export function getRecentAlerts(limit = 50) {
  return db.prepare(`SELECT * FROM alerts ORDER BY id DESC LIMIT ?`).all(Number(limit));
}

export function insertAlert({
  kind,
  sourceType,
  sourceId = null,
  store = '',
  title,
  message,
  url = '',
  pricePix = null,
  previousPix = null,
  targetPrice = null
}) {
  const info = db.prepare(`
    INSERT INTO alerts (kind, source_type, source_id, store, title, message, url, price_pix, previous_pix, target_price)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    kind,
    sourceType,
    sourceId,
    store,
    title,
    message,
    url,
    pricePix,
    previousPix,
    targetPrice
  );
  return db.prepare(`SELECT * FROM alerts WHERE id = ?`).get(info.lastInsertRowid);
}
