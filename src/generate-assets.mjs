// Gerador nativo (zero dependências) de ícones PNG em dimensões exatas (16x16, 48x48, 128x128)
// e efeitos sonoros WAV PCM 16-bit 44.1kHz para alertas de promoção no Windows.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

// CRC32 para chunks PNG
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

export function createRadarIconPng(size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.46;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const px = rowOffset + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Fundo arredondado escuro gamer (#0f172a -> #111827) com anel verde neon (#10b981)
      const normX = Math.abs(dx) / (size / 2);
      const normY = Math.abs(dy) / (size / 2);
      const squircle = Math.pow(normX, 4) + Math.pow(normY, 4);

      if (squircle > 0.92) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      let r = 14;
      let g = 22;
      let b = 38;

      // Anéis de radar verde-esmeralda
      const ring1 = Math.abs(dist - radius * 0.82) < Math.max(1.1, size * 0.055);
      const ring2 = Math.abs(dist - radius * 0.46) < Math.max(0.9, size * 0.045);
      // Raio / seta de queda de preço no centro
      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const bolt =
        (ny >= -0.45 && ny <= 0.05 && Math.abs(nx + ny * 0.55) < 0.16) ||
        (ny >= -0.05 && ny <= 0.48 && Math.abs(nx - 0.12 + ny * 0.45) < 0.16);

      if (bolt) {
        r = 52;
        g = 211;
        b = 153;
      } else if (ring1) {
        r = 16;
        g = 185;
        b = 129;
      } else if (ring2) {
        r = 6;
        g = 148;
        b = 162;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// Sintetizador WAV 16-bit mono 44.1kHz com harmônicos suaves e envelope ADSR
function synthesizeWav(notes, sampleRate = 44100) {
  const totalDuration = notes.reduce((acc, n) => Math.max(acc, n.start + n.duration), 0) + 0.08;
  const numSamples = Math.ceil(totalDuration * sampleRate);
  const pcm = Buffer.alloc(numSamples * 2);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;

    for (const n of notes) {
      if (t >= n.start && t <= n.start + n.duration) {
        const lt = t - n.start;
        const attack = Math.min(1, lt / 0.012);
        const decay = Math.exp(-lt * (n.decay || 4.5));
        const env = attack * decay * (n.gain ?? 0.45);
        // Fundamental + oitava suave + quinta leve para timbre nítido no alto-falante
        const wave =
          Math.sin(2 * Math.PI * n.freq * lt) * 0.72 +
          Math.sin(2 * Math.PI * (n.freq * 2) * lt) * 0.20 +
          Math.sin(2 * Math.PI * (n.freq * 3) * lt) * 0.08;
        sample += wave * env;
      }
    }

    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);        // PCM chunk size
  header.writeUInt16LE(1, 20);         // AudioFormat = 1 (PCM)
  header.writeUInt16LE(1, 22);         // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  header.writeUInt16LE(2, 32);         // BlockAlign
  header.writeUInt16LE(16, 34);        // BitsPerSample
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

export function ensureAssets() {
  const iconsDir = path.join(ROOT_DIR, 'extensao-navegador', 'icons');
  const publicIconsDir = path.join(ROOT_DIR, 'public', 'icons');
  const soundsDir = path.join(ROOT_DIR, 'data', 'sounds');

  fs.mkdirSync(iconsDir, { recursive: true });
  fs.mkdirSync(publicIconsDir, { recursive: true });
  fs.mkdirSync(soundsDir, { recursive: true });

  for (const size of [16, 48, 128]) {
    const fileA = path.join(iconsDir, `icon-${size}.png`);
    const fileB = path.join(publicIconsDir, `icon-${size}.png`);
    if (!fs.existsSync(fileA) || !fs.existsSync(fileB)) {
      const png = createRadarIconPng(size);
      fs.writeFileSync(fileA, png);
      fs.writeFileSync(fileB, png);
    }
  }

  // Som 1: Queda de preço (acorde ascendente duplo C5 -> E5 -> G5 cristalino)
  const dropWavPath = path.join(soundsDir, 'alert-drop.wav');
  if (!fs.existsSync(dropWavPath)) {
    const wav = synthesizeWav([
      { freq: 587.33, start: 0.00, duration: 0.22, gain: 0.45, decay: 6 }, // D5
      { freq: 739.99, start: 0.13, duration: 0.25, gain: 0.48, decay: 5 }, // F#5
      { freq: 880.00, start: 0.26, duration: 0.55, gain: 0.55, decay: 3.5 } // A5
    ]);
    fs.writeFileSync(dropWavPath, wav);
  }

  // Som 2: META BATIDA / Promoção Relâmpago (dupla fanfarra impossível de perder!)
  const targetWavPath = path.join(soundsDir, 'alert-target.wav');
  if (!fs.existsSync(targetWavPath)) {
    const wav = synthesizeWav([
      { freq: 659.25, start: 0.00, duration: 0.16, gain: 0.52, decay: 6 }, // E5
      { freq: 830.61, start: 0.12, duration: 0.16, gain: 0.54, decay: 6 }, // G#5
      { freq: 987.77, start: 0.24, duration: 0.22, gain: 0.56, decay: 5 }, // B5
      { freq: 1318.51, start: 0.38, duration: 0.45, gain: 0.62, decay: 3.2 }, // E6
      // Repetição rápida de confirmação
      { freq: 987.77, start: 0.90, duration: 0.15, gain: 0.52, decay: 6 },
      { freq: 1318.51, start: 1.04, duration: 0.65, gain: 0.65, decay: 2.6 }
    ]);
    fs.writeFileSync(targetWavPath, wav);
  }

  return { dropWavPath, targetWavPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = ensureAssets();
  console.log('Assets gerados com sucesso:', res);
}
