'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, session } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([{ scheme: 'jianyue', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true
} }]);
app.setName('简阅PDF阅读器');
// Stable across portable extraction directories and upgrades.
app.setPath('userData', path.join(app.getPath('appData'), 'JianYuePDFReader'));
app.setAppUserModelId('local.jianyue.pdfreader');

let window, rendererReady = false, pendingPath, allowClose = false, closing = false;
const root = path.resolve(__dirname, '..');
const viewUrl = 'jianyue://reader/index.html';
const findPdf = argv => argv.find(arg => typeof arg === 'string' && path.isAbsolute(arg) && /\.pdf$/i.test(arg));
pendingPath = findPdf(process.argv.slice(1));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_, argv) => {
    const file = findPdf(argv);
    if (file) { pendingPath = file; if (rendererReady) deliverPending(); }
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  function trusted(event) {
    return window && event.sender === window.webContents && event.senderFrame?.url === viewUrl;
  }

  async function readPdf(file) {
    if (!/\.pdf$/i.test(file)) throw new Error('请选择 PDF 文件');
    const bytes = await fs.readFile(file);
    return { name: path.basename(file), bytes };
  }

  async function deliverPending() {
    if (!pendingPath || !rendererReady || !window) return;
    const file = pendingPath;
    pendingPath = undefined;
    try { window.webContents.send('reader:file', await readPdf(file)); }
    catch (e) { dialog.showErrorBox('打开失败', `无法读取文件：${file}\n${e.message}`); }
  }

  async function choosePdf() {
    const result = await dialog.showOpenDialog(window, {
      title: '打开 PDF', properties: ['openFile'], filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
    });
    if (result.canceled) return null;
    return readPdf(result.filePaths[0]);
  }

  async function requestOpen() {
    try {
      const file = await choosePdf();
      if (file) window.webContents.send('reader:file', file);
    } catch (e) { dialog.showErrorBox('打开失败', e.message); }
  }

  ipcMain.handle('reader:choose-file', async event => {
    if (!trusted(event)) throw new Error('Invalid sender');
    return choosePdf();
  });
  ipcMain.on('reader:ready', event => {
    if (!trusted(event)) return;
    rendererReady = true;
    deliverPending();
  });
  ipcMain.on('reader:saved', event => {
    if (!trusted(event) || !closing) return;
    session.defaultSession.flushStorageData();
    allowClose = true;
    window.close();
  });

  app.whenReady().then(async () => {
    protocol.handle('jianyue', request => {
      const url = new URL(request.url);
      if (url.hostname !== 'reader') return new Response('Not found', { status: 404 });
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('', { status: 400 }); }
      const asset = path.resolve(root, '.' + pathname);
      if (!asset.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(asset).href);
    });
    session.defaultSession.setPermissionRequestHandler((_, __, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: /^(https?|wss?|ftp):/i.test(details.url) });
    });
    let bounds = { width: 1180, height: 820 };
    const settingsPath = path.join(app.getPath('userData'), 'window.json');
    try {
      const saved = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
      if (saved.width >= 840 && saved.height >= 560) bounds = { width: saved.width, height: saved.height };
    } catch { }
    window = new BrowserWindow({
      ...bounds, minWidth: 840, minHeight: 560, show: false,
      title: '简阅 PDF 阅读器', icon: path.join(__dirname, 'icon.ico'),
      backgroundColor: '#f4f6f8', autoHideMenuBar: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'), sandbox: true,
        contextIsolation: true, nodeIntegration: false, webSecurity: true
      }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (url !== viewUrl) event.preventDefault(); });
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    window.once('ready-to-show', () => window.show());
    window.on('close', event => {
      if (allowClose) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      const { width, height } = window.getNormalBounds();
      fs.writeFile(settingsPath, JSON.stringify({ width, height })).catch(() => {});
      window.webContents.send('reader:save-before-close');
      setTimeout(() => { if (window && !window.isDestroyed()) { allowClose = true; window.close(); } }, 4000).unref();
    });
    window.on('closed', () => { window = null; });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: '文件', submenu: [
        { label: '打开 PDF…', accelerator: 'CmdOrCtrl+O', click: requestOpen },
        { type: 'separator' }, { label: '退出', accelerator: 'Alt+F4', click: () => window.close() }
      ] },
      { label: '阅读', submenu: [
        { label: '上一页', accelerator: 'Alt+Left', click: () => window.webContents.send('reader:command', 'previous') },
        { label: '下一页', accelerator: 'Alt+Right', click: () => window.webContents.send('reader:command', 'next') },
        { label: '添加 / 移除书签', accelerator: 'CmdOrCtrl+D', click: () => window.webContents.send('reader:command', 'bookmark') },
        { type: 'separator' }, { label: '全屏', role: 'togglefullscreen' }
      ] },
      { label: '帮助', submenu: [{ label: '关于简阅', click: () => dialog.showMessageBox(window, {
        type: 'info', title: '关于简阅', message: `简阅 PDF 阅读器 ${app.getVersion()}`,
        detail: '离线阅读 · 书签 · 自动恢复阅读位置\n\n阅读记录保存在本机用户目录。\n已兼容早期 S22PDF 中文字体编码。'
      }) }] }
    ]));
    await window.loadURL(viewUrl);
  }).catch(error => { dialog.showErrorBox('启动失败', error.message); app.quit(); });
  app.on('window-all-closed', () => app.quit());
}
