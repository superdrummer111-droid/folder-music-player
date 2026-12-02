const $ = id => document.getElementById(id);
const audio = $('audio');
const EXT = /\.([^.]+)$/;

let roots = [];                // 왼쪽에 추가한 폴더들
let tree = null;               // { dirs: [각 폴더의 트리] } (가상 최상위)
const SEP = /[\\/]/;
const rootOf = p => roots.find(r => p === r || (p.startsWith(r) && SEP.test(p[r.length])));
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
async function refresh() {
  await refreshBin();
  const trees = await Promise.all(roots.map(r => api.scan(r)));
  tree = { name: '', path: '\u0000', dirs: trees, files: [] };
  if (selectedPath && !findNode(selectedPath)) selectedPath = roots[0] || null;
  for (const p of [...checked]) if (!findFile(p)) checked.delete(p);
  renderTree(); renderFiles();
}
async function addRoot() {
  const res = await api.addRoot();
  if (!res) return;
  roots = res.roots;
  for (const p of res.added) openSet.add(p);
  if (res.added.length) { selectedPath = res.added[0]; }
  await refresh();
  if (res.added.length) toast(`폴더 ${res.added.length}개를 추가했습니다.`);
  else toast('이미 추가된 폴더입니다.');
}
async function removeRoot(p) {
  roots = await api.removeRoot(p);
  if (selectedPath && rootOf(selectedPath) === undefined) { selectedPath = roots[0] || null; checked.clear(); }
  await refresh();
  toast('목록에서 뺐습니다. (실제 폴더는 그대로 있어요)');
}
$('pickBtn').onclick = addRoot;
$('refreshBtn').onclick = () => refresh();

/* ---------- 좌측 트리 ---------- */
function renderTree() {
  const ul = $('tree');
  ul.innerHTML = '';
  const has = tree && tree.dirs.length > 0;
  $('treeEmpty').hidden = has;
  if (has) tree.dirs.forEach(t => ul.appendChild(treeItem(t)));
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
  const nChecked = checkedUnder(node.path);
  if (nChecked) {
    const b = document.createElement('span');
    b.className = 'selbadge';
    b.title = `이 폴더 안에서 ${nChecked}곡 선택됨`;
    b.textContent = '✓' + nChecked;
    row.appendChild(b);
  }
  if (roots.includes(node.path)) {
    row.classList.add('root');
    const rm = document.createElement('button');
    rm.className = 'rm';
    rm.title = '목록에서 빼기 (폴더는 지워지지 않아요)';
    rm.textContent = '✕';
    rm.onclick = e => { e.stopPropagation(); removeRoot(node.path); };
    row.appendChild(rm);
  }
  row.onclick = () => {
    if (node.dirs.length) openSet.add(node.path);
    if (selectedPath !== node.path) { selectedPath = node.path; $('search').value = ''; }   // 체크는 폴더를 옮겨도 유지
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
  if (!node) { $('curPath').textContent = '왼쪽에서 폴더를 선택하세요'; $('filesEmpty').hidden = false; updateSelbar(); return; }
  const rp = rootOf(node.path) || node.path;
  const rootName = rp.split(SEP).filter(Boolean).pop() || rp;
  const rel = rootName + node.path.slice(rp.length);
  $('curPath').textContent = '📁 ' + rel.split(SEP).filter(Boolean).join(' › ');
  $('curPath').title = node.path;

  const list = visibleFiles();
  const cur = playing();
  list.forEach(f => {
    const li = document.createElement('li');
    const isPlaying = cur && cur.path === f.path;
    li.className = (isPlaying ? 'playing ' : '') + (checked.has(f.path) ? 'checked ' : '') + (layerPaths.has(f.path) ? 'layering' : '');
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
    wirePad(btn, li, f);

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

const dirOf = p => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')));
function checkedUnder(dir) {
  let n = 0;
  for (const p of checked) if (p.startsWith(dir) && SEP.test(p[dir.length])) n++;
  return n;
}
let selListOpen = false;
function updateSelbar() {
  const vis = visibleFiles();
  $('selbar').hidden = checked.size === 0;
  const nDirs = new Set([...checked].map(dirOf)).size;
  $('selCount').textContent = `${checked.size}곡 선택됨` + (nDirs > 1 ? ` · ${nDirs}개 폴더` : '');
  if (!checked.size) selListOpen = false;
  $('selListBtn').textContent = selListOpen ? '▴ 선택 목록 닫기' : '▾ 선택 목록';
  renderSelList();
  renderTree();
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
$('selListBtn').onclick = () => { selListOpen = !selListOpen; updateSelbar(); };

/* 여러 폴더에서 고른 곡 목록 */
function relPath(dir) {
  const rp = rootOf(dir) || dir;
  const rootName = rp.split(SEP).filter(Boolean).pop() || rp;
  return (rootName + dir.slice(rp.length)).split(SEP).filter(Boolean).join(' › ');
}
function renderSelList() {
  const ul = $('selList');
  ul.hidden = !selListOpen;
  ul.innerHTML = '';
  if (!selListOpen) return;
  const items = [...checked].map(p => findFile(p) || { name: p.split(SEP).pop(), path: p });
  items.sort((a, b) => a.path.localeCompare(b.path, 'ko', { numeric: true }));
  for (const f of items) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.className = 'play';
    btn.textContent = '▶';
    btn.title = '재생';
    btn.onclick = () => { queue = items.map(x => ({ ...x })); qi = queue.findIndex(x => x.path === f.path); playCurrent(); };
    wirePad(btn, li, f);
    const nm = document.createElement('span');
    nm.className = 'fname';
    nm.textContent = stripExt(f.name);
    const dir = document.createElement('span');
    dir.className = 'seldir';
    dir.textContent = relPath(dirOf(f.path));
    dir.title = '이 폴더로 가기';
    dir.onclick = () => { const d = dirOf(f.path); for (let x = d; x && rootOf(x); x = dirOf(x)) openSet.add(x); selectedPath = d; renderFiles(); };
    const rm = document.createElement('button');
    rm.className = 'icon';
    rm.title = '선택에서 빼기';
    rm.textContent = '✕';
    rm.onclick = () => { checked.delete(f.path); renderFiles(); };
    li.append(btn, nm, dir, rm);
    ul.appendChild(li);
  }
}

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
  const dest = await api.pickDest(selectedPath || roots[0]);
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
audio.onplay = () => { stopLayer(); stopShots(); renderFiles(); renderBin(); };
audio.onpause = () => { renderFiles(); renderBin(); };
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
  if (e.key === 'Escape' && layerPaths.size) stopLayer();
  if ((e.key === 'r' || e.key === 'R') && lastLayer.length) playLayered(lastLayer);
});

/* ---------- 시작 ---------- */
(async () => {
  api.onUpdateStatus(msg => toast(msg));
  api.getVersion().then(v => { $('appVer').textContent = 'v' + v; });
  await refreshBin();
  roots = await api.getRoots();
  roots.forEach(r => openSet.add(r));
  selectedPath = roots[0] || null;
  await refresh();
})();

/* ================= 오른쪽 담기함 ================= */
let binNames = new Set();
const binChecked = new Set();   // 담기함에서 체크한 곡      // 선택된 담기함에 이미 있는 파일명(소문자)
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
    li.onclick = () => { if (activeBin !== d.path) binChecked.clear(); activeBin = d.path; saveBinPrefs(); binNames = new Set(d.files.map(f => f.name.toLowerCase())); renderBin(); renderFiles(); };
    binDropTarget(li, () => d.path);
    ul.appendChild(li);
  }

  const n = binNode();
  $('binFilesHead').hidden = !n;
  $('binLayerRow').hidden = !n || n.files.length < 2;
  if (n) for (const p of [...binChecked]) if (!n.files.some(f => f.path === p)) binChecked.delete(p);
  const cnt = binChecked.size;
  $('binLayerBtn').disabled = cnt < 2;
  $('binLayerBtn').textContent = cnt >= 2 ? `🔊 체크한 ${cnt}곡 동시 재생` : '🔊 2곡 이상 체크하면 동시 재생';
  $('binAllChk').checked = !!n && n.files.length > 0 && n.files.every(f => binChecked.has(f.path));
  $('binAllChk').indeterminate = !$('binAllChk').checked && cnt > 0;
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
    if (layerPaths.has(f.path)) li.classList.add('layering');
    if (binChecked.has(f.path)) li.classList.add('checked');
    const cw = document.createElement('label');
    cw.className = 'chk';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = binChecked.has(f.path);
    cb.onchange = () => { cb.checked ? binChecked.add(f.path) : binChecked.delete(f.path); renderBin(); };
    cw.appendChild(cb);
    const btn = document.createElement('button');
    btn.className = 'play';
    btn.textContent = isPlaying && !audio.paused ? '❚❚' : '▶';
    btn.onclick = () => {
      if (isPlaying) { audio.paused ? audio.play() : audio.pause(); return; }
      queue = n.files.map(x => ({ ...x }));
      qi = queue.findIndex(x => x.path === f.path);
      playCurrent();
    };
    wirePad(btn, li, f);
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
    li.append(cw, btn, nm, del);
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

/* ================= 여러 곡 동시 재생 (Web Audio로 정확히 같은 순간에 시작) ================= */
let actx = null;
let layerSources = [];
let layerPaths = new Set();
let lastLayer = [];
const decoded = new Map();     // path -> AudioBuffer (같은 파일 다시 재생할 때 빠르게)

async function decodeFile(p) {
  if (decoded.has(p)) return decoded.get(p);
  const bytes = await api.readFile(p);
  const buf = await actx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  if (decoded.size > 200) decoded.clear();
  decoded.set(p, buf);
  return buf;
}

function stopLayer() {
  for (const s of layerSources) { s.onended = null; try { s.stop(); } catch {} }
  layerSources = [];
  if (!layerPaths.size) return;
  layerPaths = new Set();
  $('layerBar').hidden = true;
  $('nowPlaying').hidden = false;
  renderFiles(); renderBin();
}

async function playLayered(paths) {
  paths = [...new Set(paths)];
  if (!paths.length) return;
  if (paths.length === 1) toast('한 곡만 선택했어요. 그냥 재생합니다.');
  stopLayer();
  stopShots();
  audio.pause();
  actx ??= new AudioContext();
  if (actx.state === 'suspended') await actx.resume();

  const names = paths.map(p => stripExt(p.split(/[\\/]/).pop()));
  const results = await Promise.allSettled(paths.map(decodeFile));
  const ok = [], failed = [];
  results.forEach((r, i) => r.status === 'fulfilled' ? ok.push([paths[i], r.value]) : failed.push(names[i]));
  if (failed.length) toast(`재생할 수 없는 파일: ${failed.join(', ')}`, true);
  if (!ok.length) return;

  const loop = $('layerLoop').checked;
  const startAt = actx.currentTime + 0.05;
  let remaining = ok.length;
  for (const [p, buf] of ok) {
    const src = actx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    src.connect(actx.destination);
    src.onended = () => { if (--remaining === 0) stopLayer(); };
    src.start(startAt);
    layerSources.push(src);
  }
  lastLayer = paths;
  layerPaths = new Set(ok.map(x => x[0]));
  const okNames = ok.map(x => stripExt(x[0].split(/[\\/]/).pop()));
  $('layerInfo').textContent = `🔊 ${ok.length}곡 동시 재생: ${okNames.join(' + ')}`;
  $('layerInfo').title = okNames.join('\n');
  $('layerBar').hidden = false;
  $('nowPlaying').hidden = true;
  renderFiles(); renderBin();
}

$('layerBtn').onclick = () => {
  if (checked.size < 2) { toast('동시에 재생할 곡을 2개 이상 체크하세요.'); return; }
  playLayered([...checked]);
};
$('binLayerBtn').onclick = () => {
  if (binChecked.size < 2) { toast('담기함에서 동시에 재생할 곡을 2개 이상 체크하세요.'); return; }
  playLayered([...binChecked]);
};
$('binAllChk').onchange = e => {
  const n = binNode();
  if (!n) return;
  for (const f of n.files) e.target.checked ? binChecked.add(f.path) : binChecked.delete(f.path);
  renderBin();
};
$('layerStop').onclick = stopLayer;
$('layerReplay').onclick = () => playLayered(lastLayer);
$('layerLoop').onchange = () => { for (const s of layerSources) s.loop = $('layerLoop').checked; };

/* ================= 겹쳐 재생 모드: ▶를 누를 때마다 같은 음원이 겹쳐서 새로 울림 ================= */
let padMode = true;
try { padMode = localStorage.getItem('padMode') !== 'off'; } catch {}
const shots = new Set();

function ensureCtx() {
  actx ??= new AudioContext({ latencyHint: 'interactive' });
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function wirePad(btn, li, f) {
  if (!padMode) return;
  btn.classList.add('pad');
  btn.textContent = '▶';
  btn.title = '누를 때마다 겹쳐서 재생';
  btn.onclick = null;
  // 클릭(손을 뗄 때)보다 빠르게, 누르는 순간 바로 소리
  btn.onpointerdown = e => { if (e.button === 0) { e.preventDefault(); shoot(f.path, li, btn); } };
  btn.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); shoot(f.path, li, btn); } };
  li.onmouseenter = () => { ensureCtx(); decodeFile(f.path).catch(() => {}); };   // 미리 읽어두기
}
async function shoot(p, li, btn) {
  ensureCtx();
  // 다른 소리를 누르면, 플레이어에서 재생(반복) 중이던 곡과 동시 재생은 멈춤
  if (!audio.paused) audio.pause();
  if (layerPaths.size) stopLayer();
  let buf;
  try { buf = await decodeFile(p); }
  catch { toast('재생할 수 없는 파일입니다: ' + p.split(SEP).pop(), true); return; }
  const src = actx.createBufferSource();
  src.buffer = buf;
  src.connect(actx.destination);
  src.onended = () => { shots.delete(src); updateShotBar(); };
  src.start();
  shots.add(src);
  updateShotBar();
  for (const el of [li, btn]) { el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); }
}
function stopShots() {
  for (const s of shots) { s.onended = null; try { s.stop(); } catch {} }
  shots.clear();
  updateShotBar();
}
function updateShotBar() {
  $('shotBar').hidden = shots.size === 0;
  $('shotCount').textContent = `🥁 ${shots.size}개 겹쳐 재생 중`;
}
function setPadMode(on) {
  padMode = on;
  try { localStorage.setItem('padMode', on ? 'on' : 'off'); } catch {}
  $('padBtn').classList.toggle('on', on);
  $('padBtn').textContent = on ? '🥁 겹쳐 재생: 켬' : '🥁 겹쳐 재생: 끔';
  if (!on) stopShots();
  renderFiles(); renderBin();
  toast(on ? '겹쳐 재생 켬: ▶를 누를 때마다 소리가 겹쳐서 울립니다.' : '겹쳐 재생 끔: ▶가 일반 플레이어로 재생합니다.');
}
$('padBtn').onclick = () => setPadMode(!padMode);
$('shotStop').onclick = stopShots;
$('padBtn').classList.toggle('on', padMode);
$('padBtn').textContent = padMode ? '🥁 겹쳐 재생: 켬' : '🥁 겹쳐 재생: 끔';
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && shots.size) stopShots();
});
