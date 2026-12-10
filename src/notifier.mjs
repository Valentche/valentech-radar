// Notificador Nativo do Windows 10/11 (WinRT Toast com botões de compra + Alarme WAV PCM).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureAssets } from './generate-assets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { dropWavPath, targetWavPath } = ensureAssets();

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sendWindowsAlert({
  headline,
  body,
  url = 'http://localhost:3847',
  dashboardUrl = 'http://localhost:3847',
  urgent = false,
  enableToast = true,
  playSound = true
}) {
  if (!enableToast && !playSound) return Promise.resolve({ ok: true, skipped: true });

  const wavFile = urgent ? targetWavPath : dropWavPath;
  const safeHeadline = escapeXml(headline).slice(0, 120);
  const safeBody = escapeXml(body).slice(0, 220);
  const safeUrl = escapeXml(url || dashboardUrl);
  const safeDash = escapeXml(dashboardUrl);
  const iconPath = escapeXml(path.resolve(__dirname, '..', 'public', 'icons', 'icon-128.png'));

  const toastXml = `
<toast scenario="${urgent ? 'alarm' : 'reminder'}" launch="${safeUrl}">
  <visual>
    <binding template="ToastGeneric">
      <image placement="appLogoOverride" hint-crop="circle" src="file:///${iconPath.replace(/\\/g, '/')}"/>
      <text>${safeHeadline}</text>
      <text>${safeBody}</text>
    </binding>
  </visual>
  <audio silent="true"/>
  <actions>
    <action content="Comprar / Ver Oferta" arguments="${safeUrl}" activationType="protocol"/>
    <action content="Abrir Painel" arguments="${safeDash}" activationType="protocol"/>
  </actions>
</toast>`.trim();

  // Passa XML e caminho do WAV em Base64 UTF-8 para evitar qualquer problema de escape no PowerShell 5.1
  const xmlB64 = Buffer.from(toastXml, 'utf8').toString('base64');
  const wavB64 = Buffer.from(wavFile, 'utf8').toString('base64');

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
${enableToast ? `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xmlStr = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${xmlB64}'))
$xmlDoc = New-Object Windows.Data.Xml.Dom.XmlDocument
$xmlDoc.LoadXml($xmlStr)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xmlDoc)
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
` : ''}
${playSound ? `
$wavPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${wavB64}'))
if (Test-Path $wavPath) {
  $player = New-Object System.Media.SoundPlayer($wavPath)
  $player.PlaySync()
}
` : ''}
`;

  const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64');

  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encodedCommand],
      { windowsHide: true, stdio: 'ignore' }
    );
    child.on('close', (code) => resolve({ ok: code === 0, code }));
    child.on('error', (err) => resolve({ ok: false, error: err.message }));
  });
}
