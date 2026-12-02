const $ = id => document.getElementById(id);
const audio = $('audio');
const EXT = /\.([^.]+)$/;

let rootPath = null;
let tree = null;
const openSet = new Set();     // 펼쳐진 폴더 경로
let selectedPath = null;       // 우측에 보이는 폴더
const checked = new Set();     // 체크된 파일 경로
let queue = [];                // 재생 대기열 [{name, path, url}]
let qi = -1;
let shuffle = false;
let repeatMode = 'all';        // all | one | off
let dragPaths = [];
let binRoot = null;            // 담기함 위치
let binTree = null;
let activeBin = null;          // 선택된 담기함 폴더 경로
let binMode = 'copy';          // copy | move
try { binMode = localStorage.getItem('binMode') || 'copy'; activeBin = localStorage.getItem('activeBin'); } catch {}

/* ---------- 공통 ---------- */
let toastTimer;
function toast(msg, isErr = false) {
  const t = $('toast');
  t.textContent = msg; t.className = isErr ? 'err' : ''; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isErr ? 5000 : 2500);
}
const stripExt = n => n.replace(/\.[^.]+$/, '');
const total = n => n._total ??= n.files.length + n.dirs.reduce((s, d) => s + total(d), 0);
function findNode(p, n = tree) {
  if (!n) return null;
  if (n.path === p) return n;
  for (const d of n.dirs) { const r = findNode(p, d); if (r) return r; }
  return null;
}
function findFile(p, n = tree) {
  if (!n) return null;
  const f = n.files.find(f => f.path === p);
  if (f) return f;
  for (const d of n.dirs) { const r = findFile(p, d); if (r) return r; }
  return null;
}
function ask(title, value = '') {
  const dlg = $('promptDlg');
  $('promptTitle').textContent = title;
  $('promptInput').value = value;
  dlg.showModal();
  $('promptInput').select();
  return new Promise(res => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok' ? $('promptInput').value : null), { once: true }));
}
const playing = () => queue[qi] || null;

/* ---------- 폴더 열기 / 새로고침 ---------- */
async function loadRoot(p) {
  rootPath = p;
  $('rootPath').textContent = p;
  openSet.clear(); openSet.add(p);
  selectedPath = p;
  checked.clear();
  await refresh();
}
async function refresh() {
  await refreshBin();
  if (!rootPath) return;
  tree = await api.scan(rootPath);
  if (!findNode(selectedPath)) selectedPath = rootPath;
  for (const p of [...checked]) if (!findFile(p)) checked.delete(p);
  renderTree(); renderFiles();
}
$('pickBtn').onclick = async () => { const p = await api.pickRoot(); if (p) loadRoot(p); };
$('refreshBtn').onclick = () => refresh();

/* ---------- 좌측 트리 ---------- */
function renderTree() {
  const ul = $('tree');
  ul.innerHTML = '';
  $('treeEmpty').hidden = !!tree;
  if (tree) ul.appendChild(treeItem(tree));
}
function treeItem(node) {
  const isOpen = openSet.has(node.path);
  const li = document.createElement('li');
  if (!isOpen) li.className = 'collapsed';
  const row = document.createElement('div');
  row.className = 'node' + (node.path === selectedPath ? ' sel' : '');
  row.title = node.path;

  const tw = document.createElement('span');
  tw.className = 'twisty';
  tw.textContent = node.dirs.length ? (isOpen ? '▼' : '▶') : '';
  tw.onclick = e => { e.stopPropagation(); isOpen ? openSet.delete(node.path) : openSet.add(node.path); renderTree(); };
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = (isOpen && node.dirs.length ? '📂 ' : '📁 ') + node.name;
  const cnt = document.createElement('span');
  cnt.className = 'count';
  cnt.textContent = total(node);
  row.append(tw, label, cnt);
  row.onclick = () => {
    if (node.dirs.length) openSet.add(node.path);
    if (selectedPath !== node.path) { selectedPath = node.path; checked.clear(); $('search').value = ''; }
    renderTree(); renderFiles();
  };

  // 곡을 끌어다 놓으면 이 폴더로 이동 (Ctrl = 복사)
  row.ondragover = e => { if (!dragPaths.length) return; e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; row.classList.add('drop'); };
  row.ondragleave = () => row.classList.remove('drop');
  row.ondrop = e => { e.preventDefault(); row.classList.remove('drop'); putInto(dragPaths, node.path, e.ctrlKey ? 'copy' : 'move'); };

  li.appendChild(row);
  if (node.dirs.length && isOpen) {
    const sub = document.createElement('ul');
    node.dirs.forEach(d => sub.appendChild(treeItem(d)));
    li.appendChild(sub);
  }
  return li;
}

/* ---------- 우측 음원 목록 ---------- */
function visibleFiles() {
  const node = findNode(selectedPath);
  if (!node) return [];
  const q = $('search').value.trim().toLowerCase();
  return node.files.filter(f => !q || f.name.toLowerCase().includes(q));
}
function renderFiles() {
  const ul = $('files');
  ul.innerHTML = '';
  const node = findNode(selectedPath);
  $('newFolderBtn').disabled = !node;
  if (!node) { updateSelbar(); return; }
  const rel = node.path === rootPath ? node.name : tree.name + node.path.slice(rootPath.length);
  $('curPath').textContent = '📁 ' + rel.split(/[\\/]/).join(' › ');

  const list = visibleFiles();
  const cur = playing();
  list.forEach(f => {
    const li = document.createElement('li');
    const isPlaying = cur && cur.path === f.path;
    li.className = (isPlaying ? 'playing ' : '') + (checked.has(f.path) ? 'checked' : '');
    li.draggable = true;
    li.ondragstart = e => {
      dragPaths = checked.has(f.path) ? [...checked] : [f.path];
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', dragPaths.join('\n'));
    };
    li.ondragend = () => (dragPaths = []);

    const chkWrap = document.createElement('label');
    chkWrap.className = 'chk';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = checked.has(f.path);
    chk.onchange = () => { chk.checked ? checked.add(f.path) : checked.delete(f.path); li.classList.toggle('checked', chk.checked); updateSelbar(); };
    chkWrap.appendChild(chk);

    const btn = document.createElement('button');
    btn.className = 'play';
    btn.title = isPlaying && !audio.paused ? '일시정지' : '재생';
    btn.textContent = isPlaying && !audio.paused ? '❚❚' : '▶';
    btn.onclick = () => {
      if (isPlaying) { audio.paused ? audio.play() : audio.pause(); return; }
      queue = node.files.map(x => ({ ...x }));
      qi = queue.findIndex(x => x.path === f.path);
      playCurrent();
    };

    const nm = document.createElement('span');
    nm.className = 'fname';
    nm.textContent = stripExt(f.name);
    nm.title = f.name + '\n(더블클릭: 이름 바꾸기)';
    nm.ondblclick = () => startRename(nm, f);

    const ext = document.createElement('span');
    ext.className = 'ext';
    ext.textContent = (f.name.match(EXT) || [, ''])[1];

    const add = document.createElement('button');
    const inBin = binNames.has(f.name.toLowerCase());
    add.className = 'add' + (inBin ? ' in' : '');
    add.textContent = inBin ? '✓' : '＋';
    add.disabled = !activeBin;
    add.title = !activeBin ? '오른쪽 담기함에서 폴더를 먼저 만들거나 선택하세요'
      : inBin ? `이미 ‘${binName()}’에 담겨 있습니다` : `‘${binName()}’에 담기`;
    add.onclick = () => {
      if (inBin) { toast(`이미 ‘${binName()}’에 같은 이름의 파일이 있습니다.`); return; }
      putInto([f.path], activeBin, binMode);
    };

    const ren = document.createElement('button');
    ren.className = 'icon'; ren.title = '이름 바꾸기'; ren.textContent = '✏️';
    ren.onclick = () => startRename(nm, f);

    const rev = document.createElement('button');
    rev.className = 'icon'; rev.title = '탐색기에서 보기'; rev.textContent = '🔍';
    rev.onclick = () => api.reveal(f.path);

    li.append(chkWrap, btn, nm, ext, add, ren, rev);
    ul.appendChild(li);
  });

  const e = $('filesEmpty');
  e.hidden = list.length > 0;
  e.textContent = $('search').value ? '검색 결과가 없습니다.'
    : node.dirs.length ? '이 폴더에는 음원이 없습니다. 왼쪽에서 하위 폴더를 선택하세요.'
    : '이 폴더에는 음원이 없습니다.';
  updateSelbar();
}
$('search').oninput = renderFiles;

function updateSelbar() {
  const vis = visibleFiles();
  $('selbar').hidden = checked.size === 0;
  $('selCount').textContent = `${checked.size}곡 선택됨`;
  const all = $('allChk');
  all.disabled = !vis.length;
  all.checked = vis.length > 0 && vis.every(f => checked.has(f.path));
  all.indeterminate = !all.checked && vis.some(f => checked.has(f.path));
}
$('allChk').onchange = e => {
  for (const f of visibleFiles()) e.target.checked ? checked.add(f.path) : checked.delete(f.path);
  renderFiles();
};
$('clearSelBtn').onclick = () => { checked.clear(); renderFiles(); };

/* ---------- 재생 중인 파일을 건드릴 때 잠깐 놓아주기 (Windows 파일 잠금 방지) ---------- */
function releaseIfPlaying(paths) {
  const cur = playing();
  if (!cur || !paths.includes(cur.path)) return null;
  const state = { time: audio.currentTime, wasPlaying: !audio.paused };
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  return state;
}
function restorePlayback(state, oldPath, newPath) {
  // 대기열 경로 갱신
  for (const q of queue) if (q.path === oldPath && newPath) {
    const f = findFile(newPath);
    q.path = newPath; q.name = f ? f.name : q.name; q.url = f ? f.url : q.url;
  }
  if (!state) return;
  const cur = playing();
  if (!cur) return;
  audio.src = cur.url;
  audio.addEventListener('loadedmetadata', () => { audio.currentTime = state.time; if (state.wasPlaying) audio.play(); }, { once: true });
  $('nowPlaying').textContent = '♪ ' + stripExt(cur.name);
}

/* ---------- 이름 바꾸기 ---------- */
function startRename(nm, f) {
  const ext = (f.name.match(/\.[^.]+$/) || [''])[0];
  const input = document.createElement('input');
  input.value = stripExt(f.name);
  nm.textContent = '';
  nm.appendChild(input);
  input.focus(); input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return; done = true;
    const newName = input.value.trim() + ext;
    if (!save || !input.value.trim() || newName === f.name) { renderFiles(); return; }
    const state = releaseIfPlaying([f.path]);
    let newPath = null;
    try {
      newPath = await api.rename(f.path, newName);
      if (checked.delete(f.path)) checked.add(newPath);
      toast(`이름을 바꿨습니다: ${newName}`);
    } catch (err) { toast(err.message, true); }
    await refresh();
    restorePlayback(state, f.path, newPath);
    renderFiles();
  };
  input.onkeydown = e => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
    e.stopPropagation();
  };
  input.onblur = () => finish(true);
}

/* ---------- 폴더에 담기 (복사 / 이동) ---------- */
async function putInto(paths, destDir, mode) {
  if (!paths.length || !destDir) return;
  const state = mode === 'move' ? releaseIfPlaying(paths) : null;
  const oldCur = playing()?.path;
  const res = await api.putInto(paths, destDir, mode);
  const destName = destDir.split(/[\\/]/).pop();
  if (res.failed.length) toast(`일부 실패:\n${res.failed.join('\n')}`, true);
  else toast(`${res.done.length}곡을 ‘${destName}’ 폴더에 ${mode === 'move' ? '옮겼습니다' : '복사했습니다'}.`);
  if (mode === 'move') checked.clear();
  await refresh();
  if (mode === 'move' && oldCur) {
    const i = paths.indexOf(oldCur);
    restorePlayback(state, oldCur, i >= 0 ? res.done[i] : null);
  }
  renderFiles();
}
async function putSelected(mode) {
  const dest = await api.pickDest(selectedPath || rootPath);
  if (dest) putInto([...checked], dest, mode);
}
$('copyBtn').onclick = () => putSelected('copy');
$('binSelBtn').onclick = () => {
  if (!activeBin) { toast('오른쪽 담기함에서 폴더를 먼저 만들거나 선택하세요.', true); return; }
  const paths = [...checked].filter(p => !binNames.has(p.split(/[\\/]/).pop().toLowerCase()));
  const skipped = checked.size - paths.length;
  if (!paths.length) { toast('선택한 곡이 모두 이미 담겨 있습니다.'); return; }
  putInto(paths, activeBin, binMode).then(() => { if (skipped) toast(`${paths.length}곡을 담았습니다. (이미 있는 ${skipped}곡은 건너뜀)`); });
  if (binMode === 'copy') { checked.clear(); }
};
$('moveBtn').onclick = () => putSelected('move');
$('trashBtn').onclick = async () => {
  const paths = [...checked];
  if (!confirm(`${paths.length}곡을 휴지통으로 보낼까요?`)) return;
  releaseIfPlaying(paths);
  let n = 0;
  for (const p of paths) { try { await api.trash(p); n++; } catch (err) { toast(err.message, true); } }
  checked.clear();
  toast(`${n}곡을 휴지통으로 보냈습니다.`);
  await refresh();
};
$('newFolderBtn').onclick = async () => {
  if (!selectedPath) return;
  const name = await ask('새 폴더 이름', '새 폴더');
  if (!name) return;
  try {
    const p = await api.newFolder(selectedPath, name);
    openSet.add(selectedPath);
    await refresh();
    toast(`‘${name}’ 폴더를 만들었습니다. 곡을 끌어다 놓아 담아보세요.`);
    void p;
  } catch (err) { toast(err.message, true); }
};

/* ---------- 재생 ---------- */
function playCurrent() {
  const f = playing();
  if (!f) return;
  audio.src = f.url;
  audio.play().catch(() => {});
  $('nowPlaying').textContent = '♪ ' + stripExt(f.name);
  document.title = stripExt(f.name) + ' — 폴더 음악 플레이어';
  renderFiles(); renderBin();
}
function next(auto = false) {
  if (!queue.length) return;
  if (auto && repeatMode === 'one') { audio.currentTime = 0; audio.play(); return; }
  if (shuffle && queue.length > 1) {
    let n; do { n = Math.floor(Math.random() * queue.length); } while (n === qi);
    qi = n;
  } else if (qi + 1 < queue.length) qi++;
  else if (!auto || repeatMode === 'all') qi = 0;
  else return;
  playCurrent();
}
function prev() {
  if (!queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  qi = qi > 0 ? qi - 1 : queue.length - 1;
  playCurrent();
}
audio.onended = () => next(true);
audio.onplay = audio.onpause = () => { renderFiles(); renderBin(); };
audio.onerror = () => {
  const f = playing();
  if (f && audio.getAttribute('src')) $('nowPlaying').textContent = '⚠ 재생할 수 없는 파일: ' + f.name;
};
$('nextBtn').onclick = () => next();
$('prevBtn').onclick = prev;
$('shuffleBtn').onclick = () => { shuffle = !shuffle; $('shuffleBtn').classList.toggle('on', shuffle); };
const repeatLabels = { all: '🔁 폴더반복', one: '🔂 한곡반복', off: '➡ 반복없음' };
$('repeatBtn').onclick = () => {
  repeatMode = { all: 'one', one: 'off', off: 'all' }[repeatMode];
  $('repeatBtn').textContent = repeatLabels[repeatMode];
};
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || $('promptDlg').open) return;
  if (e.code === 'Space') { e.preventDefault(); if (audio.getAttribute('src')) audio.paused ? audio.play() : audio.pause(); }
  if (e.key === 'F5') { e.preventDefault(); refresh(); }
});

/* ---------- 시작 ---------- */
(async () => {
  api.onUpdateStatus(msg => toast(msg));
  api.getVersion().then(v => { $('appVer').textContent = 'v' + v; });
  await refreshBin();
  const last = await api.getLastRoot();
  if (last) loadRoot(last);
})();

/* ================= 오른쪽 담기함 ================= */
let binNames = new Set();      // 선택된 담기함에 이미 있는 파일명(소문자)
const binName = () => activeBin ? activeBin.split(/[\\/]/).pop() : '';
const binNode = () => binTree && binTree.dirs.find(d => d.path === activeBin);
function saveBinPrefs() {
  try { localStorage.setItem('binMode', binMode); localStorage.setItem('activeBin', activeBin || ''); } catch {}
}

async function refreshBin() {
  if (!binRoot) binRoot = await api.getBinRoot();
  binTree = await api.scan(binRoot);
  if (activeBin && !binNode()) activeBin = null;
  if (!activeBin && binTree.dirs.length) activeBin = binTree.dirs[0].path;
  saveBinPrefs();
  const n = binNode();
  binNames = new Set(n ? n.files.map(f => f.name.toLowerCase()) : []);
  renderBin();
}

function binDropTarget(el, destPath) {
  el.ondragover = e => { if (!dragPaths.length) return; e.preventDefault(); e.dataTransfer.dropEffect = binMode; el.classList.add('drop'); };
  el.ondragleave = () => el.classList.remove('drop');
  el.ondrop = e => {
    e.preventDefault(); el.classList.remove('drop');
    const dest = destPath();
    if (dest) putInto(dragPaths, dest, binMode);
  };
}

function renderBin() {
  $('binRootLabel').textContent = binRoot ? '\u200E' + binRoot + '\u200E' : '';
  $('binRootLabel').title = binRoot || '';
  $('modeCopy').classList.toggle('on', binMode === 'copy');
  $('modeMove').classList.toggle('on', binMode === 'move');

  const ul = $('bins');
  ul.innerHTML = '';
  const dirs = binTree ? binTree.dirs : [];
  $('binsEmpty').hidden = dirs.length > 0;
  for (const d of dirs) {
    const li = document.createElement('li');
    li.className = d.path === activeBin ? 'active' : '';
    li.title = d.path;
    li.innerHTML = '<span></span><span class="bname"></span><span class="count"></span>';
    li.children[0].textContent = d.path === activeBin ? '📂' : '📁';
    li.children[1].textContent = d.name;
    li.children[2].textContent = d.files.length;
    li.onclick = () => { activeBin = d.path; saveBinPrefs(); binNames = new Set(d.files.map(f => f.name.toLowerCase())); renderBin(); renderFiles(); };
    binDropTarget(li, () => d.path);
    ul.appendChild(li);
  }

  const n = binNode();
  $('binFilesHead').hidden = !n;
  const fl = $('binFiles');
  fl.innerHTML = '';
  binDropTarget(fl, () => activeBin);
  if (!n) return;
  $('binActiveName').textContent = `📂 ${n.name} (${n.files.length}곡)`;
  const cur = playing();
  if (!n.files.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.style.padding = '12px 6px';
    li.textContent = '비어 있습니다. 곡을 여기로 끌어다 놓거나 ＋를 누르세요.';
    fl.appendChild(li);
  }
  for (const f of n.files) {
    const li = document.createElement('li');
    const isPlaying = cur && cur.path === f.path;
    if (isPlaying) li.className = 'playing';
    const btn = document.createElement('button');
    btn.className = 'play';
    btn.textContent = isPlaying && !audio.paused ? '❚❚' : '▶';
    btn.onclick = () => {
      if (isPlaying) { audio.paused ? audio.play() : audio.pause(); return; }
      queue = n.files.map(x => ({ ...x }));
      qi = queue.findIndex(x => x.path === f.path);
      playCurrent();
    };
    const nm = document.createElement('span');
    nm.className = 'fname';
    nm.textContent = stripExt(f.name);
    nm.title = f.name;
    const del = document.createElement('button');
    del.className = 'icon';
    del.title = '담기함에서 빼기 (휴지통으로)';
    del.textContent = '✕';
    del.onclick = async () => {
      releaseIfPlaying([f.path]);
      try { await api.trash(f.path); toast(`‘${stripExt(f.name)}’을(를) 담기함에서 뺐습니다.`); }
      catch (err) { toast(err.message, true); }
      await refresh();
    };
    li.append(btn, nm, del);
    fl.appendChild(li);
  }
}

$('binNewBtn').onclick = async () => {
  if (!binRoot) binRoot = await api.getBinRoot();
  const name = await ask('담기함에 만들 새 폴더 이름', '새 모음');
  if (!name) return;
  try {
    activeBin = await api.newFolder(binRoot, name);
    saveBinPrefs();
    await refresh();
    toast(`‘${name}’ 폴더를 만들었습니다. 이제 ＋를 누르면 여기에 담깁니다.`);
  } catch (err) { toast(err.message, true); }
};
$('binRenameBtn').onclick = async () => {
  if (!activeBin) return;
  const name = await ask('폴더 이름 바꾸기', binName());
  if (!name || name === binName()) return;
  const old = activeBin;
  const affected = queue.some(q => q.path.startsWith(old));
  if (affected) releaseIfPlaying([playing()?.path]);
  try { activeBin = await api.renameDir(old, name); saveBinPrefs(); }
  catch (err) { toast(err.message, true); }
  if (affected) { queue = []; qi = -1; $('nowPlaying').textContent = '재생 중인 곡 없음'; }
  await refresh();
};
$('binRevealBtn').onclick = () => activeBin && api.openPath(activeBin);
$('binOpenRootBtn').onclick = () => binRoot && api.openPath(binRoot);
$('binPickRootBtn').onclick = async () => {
  const p = await api.pickBinRoot();
  if (!p) return;
  binRoot = p; activeBin = null;
  await refresh();
  toast('담기함 위치를 바꿨습니다.');
};
$('modeCopy').onclick = () => { binMode = 'copy'; saveBinPrefs(); renderBin(); };
$('modeMove').onclick = () => { binMode = 'move'; saveBinPrefs(); renderBin(); };
