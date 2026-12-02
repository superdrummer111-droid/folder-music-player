const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args).catch(err => {
  // Electron이 붙이는 "Error invoking remote method ..." 접두어 제거
  throw new Error(String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
});

contextBridge.exposeInMainWorld('api', {
  getRoots: () => call('get-roots'),
  addRoot: () => call('add-root'),
  removeRoot: (p) => call('remove-root', p),
  pickDest: (defaultPath) => call('pick-dest', defaultPath),
  scan: (root) => call('scan', root),
  rename: (oldPath, newName) => call('rename', oldPath, newName),
  putInto: (paths, destDir, mode) => call('put-into', paths, destDir, mode),
  newFolder: (parent, name) => call('new-folder', parent, name),
  trash: (p) => call('trash', p),
  reveal: (p) => call('reveal', p),
  getBinRoot: () => call('get-bin-root'),
  pickBinRoot: () => call('pick-bin-root'),
  renameDir: (p, name) => call('rename-dir', p, name),
  openPath: (p) => call('open-path', p),
  getVersion: () => call('get-version'),
  readFile: (p) => call('read-file', p),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (e, msg) => cb(msg)),
});
