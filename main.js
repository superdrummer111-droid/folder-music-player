const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { autoUpdater } = require('electron-updater');

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

/* 폴더 트리 읽기 (숨김 폴더 제외, 읽기 실패한 폴더는 건너뜀) */
function scan(dir) {
  const node = { name: path.basename(dir) || dir, path: dir, dirs: [], files: [] };
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return node; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) node.dirs.push(scan(full));
    else if (e.isFile() && AUDIO_EXT.test(e.name)) {
      node.files.push({ name: e.name, path: full, url: pathToFileURL(full).href });
    }
  }
  const coll = new Intl.Collator('ko', { numeric: true });
  node.dirs.sort((a, b) => coll.compare(a.name, b.name));
  node.files.sort((a, b) => coll.compare(a.name, b.name));
  return node;
}

/* 같은 이름이 있으면 "이름 (1).mp3" 식으로 비어있는 이름을 찾음 */
function uniquePath(dir, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let p = path.join(dir, fileName), n = 1;
  while (fs.existsSync(p)) p = path.join(dir, `${base} (${n++})${ext}`);
  return p;
}

function movePath(src, dest) {
  try { fs.renameSync(src, dest); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;          // 다른 드라이브로 이동할 때
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

function createWindow() {
  const s = readSettings();
  const win = new BrowserWindow({
    width: Math.max(s.width || 1360, 1000), height: s.height || 760, minWidth: 900, minHeight: 420,
    title: '폴더 음악 플레이어',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile('index.html');
  win.webContents.once('did-finish-load', () => setupAutoUpdate(win));
  win.on('close', () => { const [w, h] = win.getSize(); writeSettings({ width: w, height: h }); });
}

/* 왼쪽 탐색기에 보이는 폴더들 (여러 개) */
function getRoots() {
  const st = readSettings();
  const roots = st.roots || (st.root ? [st.root] : []);
  return roots.filter(r => fs.existsSync(r));
}
ipcMain.handle('get-roots', () => getRoots());
ipcMain.handle('add-root', async (e) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: '탐색기에 추가할 폴더 선택', properties: ['openDirectory', 'multiSelections'],
  });
  if (res.canceled) return null;
  const roots = getRoots();
  const added = [];
  for (const p of res.filePaths) if (!roots.includes(p)) { roots.push(p); added.push(p); }
  writeSettings({ roots });
  return { roots, added };
});
ipcMain.handle('remove-root', (e, p) => {
  const roots = getRoots().filter(r => r !== p);
  writeSettings({ roots });
  return roots;
});
ipcMain.handle('pick-dest', async (e, defaultPath) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: '담을 폴더 선택', defaultPath, properties: ['openDirectory', 'createDirectory'],
  });
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle('scan', (e, root) => scan(root));

/* 담기함 위치 (기본: 내 음악\담기함) */
ipcMain.handle('get-bin-root', () => {
  const r = readSettings().binRoot || path.join(app.getPath('music'), '담기함');
  fs.mkdirSync(r, { recursive: true });
  return r;
});
ipcMain.handle('pick-bin-root', async (e) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: '담기함으로 쓸 폴더 선택', properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled) return null;
  writeSettings({ binRoot: res.filePaths[0] });
  return res.filePaths[0];
});
ipcMain.handle('rename-dir', (e, oldPath, newName) => {
  newName = newName.trim();
  if (!newName || /[\\/:*?"<>|]/.test(newName)) throw new Error('폴더 이름이 올바르지 않습니다.');
  const dest = path.join(path.dirname(oldPath), newName);
  if (dest === oldPath) return oldPath;
  if (fs.existsSync(dest) && dest.toLowerCase() !== oldPath.toLowerCase()) throw new Error('같은 이름의 폴더가 이미 있습니다.');
  fs.renameSync(oldPath, dest);
  return dest;
});
ipcMain.handle('open-path', (e, p) => shell.openPath(p));

ipcMain.handle('rename', (e, oldPath, newName) => {
  newName = newName.trim();
  if (!newName || /[\\/:*?"<>|]/.test(newName)) throw new Error('파일명에 \\ / : * ? " < > | 는 쓸 수 없습니다.');
  if (!path.extname(newName)) newName += path.extname(oldPath);   // 확장자 빠뜨리면 유지
  const dest = path.join(path.dirname(oldPath), newName);
  if (dest === oldPath) return oldPath;
  if (fs.existsSync(dest) && dest.toLowerCase() !== oldPath.toLowerCase()) throw new Error('같은 이름의 파일이 이미 있습니다.');
  fs.renameSync(oldPath, dest);
  return dest;
});

ipcMain.handle('put-into', (e, paths, destDir, mode) => {
  const done = [], failed = [];
  for (const src of paths) {
    try {
      if (path.dirname(src) === destDir && mode === 'move') { done.push(src); continue; }
      const dest = uniquePath(destDir, path.basename(src));
      if (mode === 'move') movePath(src, dest); else fs.copyFileSync(src, dest);
      done.push(dest);
    } catch (err) { failed.push(`${path.basename(src)}: ${err.message}`); }
  }
  return { done, failed };
});

ipcMain.handle('new-folder', (e, parent, name) => {
  name = name.trim();
  if (!name || /[\\/:*?"<>|]/.test(name)) throw new Error('폴더 이름이 올바르지 않습니다.');
  const p = path.join(parent, name);
  if (fs.existsSync(p)) throw new Error('같은 이름의 폴더가 이미 있습니다.');
  fs.mkdirSync(p);
  return p;
});

ipcMain.handle('trash', async (e, p) => { await shell.trashItem(p); });
ipcMain.handle('reveal', (e, p) => shell.showItemInFolder(p));

/* ---------- 자동 업데이트 (GitHub Releases) ---------- */
function setupAutoUpdate(win) {
  if (!app.isPackaged) return;
  const send = (msg) => { if (!win.isDestroyed()) win.webContents.send('update-status', msg); };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (info) => send(`새 버전 ${info.version}을(를) 받는 중입니다…`));
  autoUpdater.on('update-downloaded', async (info) => {
    const r = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['지금 재시작', '나중에'], defaultId: 0, cancelId: 1,
      title: '업데이트 준비 완료',
      message: `새 버전 ${info.version}이(가) 준비됐습니다.`,
      detail: '지금 재시작하면 바로 적용됩니다. ‘나중에’를 누르면 앱을 끌 때 자동으로 적용됩니다.',
    });
    if (r.response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on('error', () => {});   // 인터넷이 없을 때 등은 조용히 무시
  autoUpdater.checkForUpdates().catch(() => {});
}
ipcMain.handle('get-version', () => app.getVersion());
ipcMain.handle('read-file', (e, p) => fs.readFileSync(p));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
