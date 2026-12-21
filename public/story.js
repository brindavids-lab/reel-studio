const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PROMPT = 'make my story movie';
const HEROES = [['boy', 'Boy'], ['girl', 'Girl'], ['child', 'Just "child"']];
const RELATIONS = ['Parent', 'Grandparent', 'Aunt or uncle', 'Sibling', 'Godparent', 'Family friend', 'Teacher', 'Other'];
const OCCASIONS = [
  ['Birthday', '🎂'], ['Christmas', '🎄'], ['Just because', '💛'], ['A big achievement', '🌟'],
  ['Bedtime story', '🌙'], ['Welcome home', '🏡'], ['Get well soon', '🩹'], ['Something else', '✨'],
];
const NEXT = { 1: 'Next: your child', 2: 'Next: the occasion', 3: 'Next: photo and options', 4: 'Send to Claude' };

const defaults = () => ({
  adventureId: '', childName: '', pronunciation: '', hero: 'child', age: 6, voice: 'af_heart', relationship: '',
  fromName: '', occasion: 'Just because', occasionNote: '', details: '', length: 3, format: '16x9', variants: 2,
  captions: true, consent: false,
});

const state = { config: null, story: null, step: 1, settings: defaults(), photoUrl: '', poll: null };

const api = async (url, opts) => {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
};

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 3400);
}

const adventure = () => state.config.adventures.find((a) => a.id === state.settings.adventureId);
const firstName = () => state.settings.childName.trim().split(/\s+/)[0] || '';

/* ---------- title card preview ---------- */
function renderPoster() {
  const a = adventure() || state.config.adventures[0];
  const p = $('#poster');
  p.style.setProperty('--c1', a.colors[0]);
  p.style.setProperty('--c2', a.colors[1]);
  p.classList.toggle('tall', state.settings.format === '9x16');
  $('#posterEmoji').textContent = a.emoji;
  const font = state.config.fonts?.[a.titleFont];
  $('#posterTitle').style.fontFamily = font ? `'st-${a.titleFont}', sans-serif` : '';
  $('#posterTitle').textContent = adventure() ? a.titleTemplate.replace('{name}', firstName() || 'Your child') : 'Pick an adventure';
  $('#posterKicker').textContent = firstName() ? `A story starring ${firstName()}` : 'A story starring your child';
  const ph = $('#posterPhoto');
  ph.style.backgroundImage = state.photoUrl ? `url("${state.photoUrl}")` : '';
  ph.classList.toggle('has', Boolean(state.photoUrl));
  $('#dockTitle').textContent = adventure() ? a.titleTemplate.replace('{name}', firstName() || 'Your child') : 'New story';
  $('#dockSub').textContent = summary();
}

function summary() {
  const s = state.settings;
  if (!s.adventureId) return 'Pick an adventure to start';
  const bits = [s.childName ? `${s.childName}, age ${s.age}` : 'Add your child', s.occasion, `${s.length} min`, s.format === '9x16' ? 'phone' : 'TV'];
  return bits.join(' · ');
}

/* ---------- panels ---------- */
function seg(el, options, value, onPick) {
  el.innerHTML = options.map(([v, label]) => `<button type="button" data-v="${esc(v)}" class="${String(v) === String(value) ? 'on' : ''}">${esc(label)}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    onPick(b.dataset.v);
  };
}

function render() {
  const s = state.settings;
  $('#adventures').innerHTML = state.config.adventures
    .map(
      (a) => `<button type="button" class="adv ${a.id === s.adventureId ? 'on' : ''}" data-id="${a.id}" style="--c1:${a.colors[0]};--c2:${a.colors[1]}">
        <span class="em">${a.emoji}</span><span class="nm">${esc(a.name)}</span><span class="tg">${esc(a.tagline)}</span></button>`,
    )
    .join('');
  seg($('#heroSeg'), HEROES, s.hero, (v) => set({ hero: v }));
  $('#relationChips').innerHTML = RELATIONS.map((r) => `<button type="button" class="chip plain ${r === s.relationship ? 'on' : ''}" data-v="${esc(r)}">${esc(r)}</button>`).join('');
  $('#occasions').innerHTML = OCCASIONS.map(([o, e]) => `<button type="button" class="occ ${o === s.occasion ? 'on' : ''}" data-v="${esc(o)}"><i>${e}</i>${esc(o)}</button>`).join('');
  seg($('#lengthSeg'), Object.keys(state.config.lengths).map((m) => [m, `${m} minutes`]), s.length, (v) => set({ length: Number(v) }));
  seg($('#formatSeg'), [['16x9', 'TV or laptop'], ['9x16', 'Phone']], s.format, (v) => set({ format: v }));
  seg($('#variantSeg'), [[1, '1 (fastest)'], [2, '2'], [3, '3 (best)']], s.variants, (v) => set({ variants: Number(v) }));
  for (const k of ['childName', 'pronunciation', 'fromName', 'occasionNote', 'details']) if ($('#' + k).value !== s[k]) $('#' + k).value = s[k] || '';
  $('#age').value = String(s.age);
  $('#voice').value = s.voice;
  $('#captions').checked = s.captions !== false;
  $('#consent').checked = Boolean(s.consent);
  renderPoster();
}

function set(patch) {
  Object.assign(state.settings, patch);
  saveDraft();
  render();
}

function saveDraft() {
  if (state.story) localStorage.setItem('story-draft-' + state.story.id, JSON.stringify(state.settings));
  else localStorage.setItem('story-draft-new', JSON.stringify(state.settings));
}

/* ---------- steps ---------- */
function canGo(step) {
  const s = state.settings;
  if (step >= 2 && !s.adventureId) return 'Pick an adventure first.';
  if (step >= 3 && !s.childName.trim()) return "Add your child's name first.";
  if (step >= 5 && !state.story) return 'Add a photo first.';
  if (step >= 5 && !s.consent) return 'Tick the permission box first.';
  return '';
}

function go(step) {
  const done = state.story && state.story.status !== 'draft';
  if (step === 5 && !done) return submit(lines($('#changes').value));
  const why = canGo(step);
  if (why) return toast(why);
  state.step = step;
  for (let i = 1; i <= 5; i++) $('#panel' + i).hidden = i !== step;
  document.querySelectorAll('#steps button').forEach((b) => {
    const n = Number(b.dataset.step);
    b.classList.toggle('on', n === step);
    b.disabled = n === 5 ? !done : false;
  });
  $('#btnBack').hidden = step === 1 || step === 5;
  $('#btnNext').hidden = step === 5;
  $('#btnNext').textContent = NEXT[step] || '';
  if (step === 5) renderHandoff();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const lines = (text) => String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);

/* ---------- photo ---------- */
// Re-draws the photo as a JPEG, at most 1600 px. This converts iPhone HEIC photos and drops location data.
async function toJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('This browser cannot open that photo. Try a JPG or PNG.'));
      i.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function upload(file) {
  if (!file) return;
  try {
    const blob = await toJpeg(file);
    const bar = $('#upbar div');
    bar.style.width = '30%';
    const url = state.story && state.story.status === 'draft' ? `/api/stories/${state.story.id}/photo?name=photo.jpg` : '/api/stories?name=photo.jpg';
    const story = await api(url, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
    bar.style.width = '100%';
    setTimeout(() => (bar.style.width = '0'), 600);
    const draft = state.settings;
    state.story = story;
    localStorage.removeItem('story-draft-new');
    state.settings = draft;
    saveDraft();
    showPhoto();
    await refreshList();
    toast('Photo added. It stays on this computer.');
  } catch (err) {
    toast(err.message);
  }
}

function showPhoto() {
  state.photoUrl = state.story ? `/stories/${state.story.id}/photo?t=${Date.now()}` : '';
  $('#dropText').innerHTML = state.photoUrl
    ? `<img src="${state.photoUrl}" alt="Your child's photo"><b>Looking good.</b> Click to change the photo.`
    : '<b>Drop a photo here</b> or click to choose one<br><small>jpg, png or webp. On iPhone, photos convert on upload.</small>';
  $('#drop').classList.toggle('has', Boolean(state.photoUrl));
  renderPoster();
}

/* ---------- hand-off to Claude ---------- */
async function submit(changes) {
  const why = canGo(5);
  if (why) return toast(why);
  try {
    state.story = await api(`/api/stories/${state.story.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: state.settings, changes }),
    });
    $('#handoff').dataset.key = '';
    await refreshList();
    go(5);
    startPoll();
  } catch (err) {
    toast(err.message);
  }
}

function startPoll() {
  clearInterval(state.poll);
  state.poll = setInterval(async () => {
    if (!state.story) return;
    try {
      state.story = await api(`/api/stories/${state.story.id}`);
      renderHandoff();
      if (['done', 'error'].includes(state.story.status)) clearInterval(state.poll);
    } catch {}
  }, 2500);
}

function gallery(st) {
  if (!st.scenes?.length) return '';
  const tall = st.settings?.format === '9x16';
  return `<h2>${esc(st.title || 'The story')}, scene by scene</h2><div class="gallery ${tall ? 'tall' : ''}">${st.scenes
    .map(
      (s) => `<figure>${s.image ? `<img loading="lazy" src="/stories/${st.id}/image/${s.image}?t=${encodeURIComponent(st.updatedAt)}" alt="Scene ${s.id}">` : '<div class="noimg">Drawing…</div>'}
      <figcaption><b>${s.id}.</b> ${esc(s.narration)}</figcaption></figure>`,
    )
    .join('')}</div>`;
}

function renderHandoff() {
  const box = $('#handoff');
  const st = state.story;
  if (!st || state.step !== 5) return;
  const key = [st.status, st.message, st.progress, st.revision, st.output, st.scenes?.map((s) => s.image).join()].join('|');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const warn = st.faceWarning ? `<div class="warn">${esc(st.faceWarning)}</div>` : '';
  const name = esc(firstName() || 'your child');

  if (st.status === 'submitted') {
    box.innerHTML = `<div class="status"><h3>Sent. Now ask Claude to make it.</h3>
      <p>Your choices are saved. Switch to Claude (the app where you installed Reel Studio) and send this message:</p>
      <div class="prompt"><code>${PROMPT}</code><button class="primary" id="copyPrompt">Copy</button></div>
      <div class="meter"><div style="width:4%"></div></div>
      <p>Waiting for Claude. This page updates by itself.</p></div>`;
    $('#copyPrompt').onclick = async () => {
      try {
        await navigator.clipboard.writeText(PROMPT);
        toast('Copied. Paste it into Claude.');
      } catch {
        toast('Copy failed. Type it into Claude instead.');
      }
    };
  } else if (st.status === 'working') {
    box.innerHTML = `<div class="status"><h3>Claude is making ${name}'s movie</h3><p>${esc(st.message || 'Writing the story')}</p>
      <div class="meter"><div style="width:${st.progress || 2}%"></div></div>
      <p>Drawing each scene takes about a minute on a typical graphics card. You can close this page and come back.</p>${warn}${gallery(st)}</div>`;
  } else if (st.status === 'done') {
    box.innerHTML = `<div class="status result"><h3>${name}'s movie is ready</h3>
      <video controls playsinline src="/stories/${st.id}/output?v=${st.revision}"></video>
      <div class="row"><a class="primary" href="/stories/${st.id}/download">Download movie</a><button class="ghost" id="again">Make another story</button></div>
      ${warn}
      <div class="field"><label>Want changes? <small>One per line, for example "redo scene 4, it doesn't look like her"</small></label>
      <textarea id="revise" rows="3" placeholder="make the ending calmer for bedtime&#10;redo scene 4&#10;add our dog Biscuit"></textarea></div>
      <div class="row"><button class="ghost" id="sendRevise">Send changes to Claude</button></div>${gallery(st)}</div>`;
    $('#again').onclick = () => newStory();
    $('#sendRevise').onclick = () => {
      const l = lines($('#revise').value);
      if (!l.length) return toast('Write at least one change first.');
      submit(l);
    };
  } else if (st.status === 'error') {
    box.innerHTML = `<div class="status"><h3>Something went wrong</h3><div class="error">${esc(st.message)}</div>
      <p>Tell Claude what happened, or send it again.</p><div class="row"><button class="primary" id="retry">Send again</button></div></div>`;
    $('#retry').onclick = () => submit(st.changes || []);
  } else {
    box.innerHTML = '';
  }
}

/* ---------- stories list ---------- */
async function refreshList() {
  const list = await api('/api/stories');
  const sel = $('#storySelect');
  sel.innerHTML =
    '<option value="">New story</option>' +
    list
      .filter((s) => s.status !== 'draft' || s.id === state.story?.id)
      .map((s) => `<option value="${s.id}">${esc(s.settings?.childName || 'Draft')} · ${esc(s.title || s.settings?.adventureId || 'not sent yet')} · ${esc(s.status)}</option>`)
      .join('');
  sel.value = state.story?.id || '';
}

async function openStory(id) {
  if (!id) return newStory();
  state.story = await api(`/api/stories/${id}`);
  const saved = localStorage.getItem('story-draft-' + id);
  state.settings = { ...defaults(), ...(saved ? JSON.parse(saved) : {}), ...(state.story.settings || {}) };
  $('#changes').value = '';
  showPhoto();
  render();
  if (state.story.status === 'draft') go(4);
  else {
    $('#handoff').dataset.key = '';
    go(5);
    if (!['done', 'error'].includes(state.story.status)) startPoll();
  }
}

function newStory() {
  clearInterval(state.poll);
  state.story = null;
  state.settings = defaults();
  $('#changes').value = '';
  showPhoto();
  render();
  refreshList();
  go(1);
}

/* ---------- wiring ---------- */
function wire() {
  $('#adventures').onclick = (e) => {
    const b = e.target.closest('.adv');
    if (b) set({ adventureId: b.dataset.id });
  };
  $('#relationChips').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) set({ relationship: b.dataset.v });
  };
  $('#occasions').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) set({ occasion: b.dataset.v });
  };
  for (const k of ['childName', 'pronunciation', 'fromName', 'occasionNote', 'details']) {
    $('#' + k).addEventListener('input', (e) => {
      state.settings[k] = e.target.value;
      saveDraft();
      renderPoster();
    });
  }
  $('#age').onchange = (e) => set({ age: Number(e.target.value) });
  $('#voice').onchange = (e) => set({ voice: e.target.value });
  $('#captions').onchange = (e) => set({ captions: e.target.checked });
  $('#consent').onchange = (e) => set({ consent: e.target.checked });
  $('#file').onchange = (e) => upload(e.target.files[0]);
  const drop = $('#drop');
  drop.addEventListener('dragover', (e) => (e.preventDefault(), drop.classList.add('over')));
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    upload(e.dataTransfer.files[0]);
  });
  $('#steps').onclick = (e) => {
    const b = e.target.closest('button');
    if (b && !b.disabled) go(Number(b.dataset.step));
  };
  $('#btnNext').onclick = () => go(state.step + 1);
  $('#btnBack').onclick = () => go(state.step - 1);
  $('#storySelect').onchange = (e) => openStory(e.target.value).catch((err) => toast(err.message));
}

async function init() {
  const [config, fonts] = await Promise.all([api('/api/story-config'), api('/api/config')]);
  state.config = { ...config, fonts: Object.fromEntries(fonts.fonts.map((f) => [f.id, f])) };
  const css = Object.values(state.config.fonts)
    .map((f) => `@font-face{font-family:'st-${f.id}';src:url('/fonts/${f.file}');font-display:swap}`)
    .join('\n');
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  $('#age').innerHTML = Array.from({ length: 11 }, (_, i) => i + 2).map((n) => `<option value="${n}">${n}</option>`).join('');
  $('#voice').innerHTML = config.voices.map((v) => `<option value="${v.id}">${esc(v.label)}</option>`).join('');
  const saved = localStorage.getItem('story-draft-new');
  if (saved) state.settings = { ...defaults(), ...JSON.parse(saved) };
  wire();
  render();
  await refreshList();
  go(1);
  if (!config.engines) $('#posterHint').textContent += ' First time? Ask Claude to "install the story movie engines".';
}

init().catch((err) => toast(err.message));
