import * as pdfjs from './vendor/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', import.meta.url).href;
const $ = id => document.getElementById(id);
let lessons = [], current, doc, cards = [], index = 0, renderTask, renderQueue = Promise.resolve(), revision = 0, busy = false, voices = [], speechVersion = 0;
let overrides = {}, cardLoads = new Map(), activeUtterance;
const synth = window.speechSynthesis;
const key = () => `english-cards:${current.id}:${current.pdf}`;
const readLocal = () => { if (current?.temporary) return {}; try { return JSON.parse(localStorage.getItem(key()) || '{}'); } catch { return {}; } };
function stop() { speechVersion++; activeUtterance = null; synth?.cancel(); $('speak').querySelector('span').textContent = 'Nghe phát âm'; }
function controls() {
  $('prev').disabled = busy || !doc || index === 0;
  $('next').textContent = cards.length && index === cards.length - 1 ? '↻ Bắt đầu lại' : 'Thẻ tiếp →';
  $('next').disabled = busy || !doc || cards.length < 2;
  $('random').disabled = busy || !doc || cards.length < 2;
  $('speak').disabled = busy || !synth || !doc || !cards[index]?.trim();
  $('text').disabled = busy || !doc || typeof cards[index] !== 'string';
  $('export').disabled = busy || !doc;
  $('library').disabled = busy;
  $('retry').disabled = busy;
  $('upload').disabled = busy;
}
async function loadCardText(pageIndex) {
  if (typeof cards[pageIndex] === 'string') return cards[pageIndex];
  if (cardLoads.has(pageIndex)) return cardLoads.get(pageIndex);
  const lesson = current, document = doc, pageNo = pageIndex + 1;
  const local = readLocal();
  const promise = (async () => {
    let text = typeof local?.[pageNo] === 'string'
      ? local[pageNo]
      : overrides[pageNo];
    if (typeof text !== 'string') {
      const page = await document.getPage(pageNo);
      const content = await page.getTextContent();
      text = content.items.map(item => item.str).join(' ').trim();
    }
    if (lesson === current && document === doc) cards[pageIndex] = text;
    return text;
  })();
  cardLoads.set(pageIndex, promise);
  try { return await promise; }
  finally { if (cardLoads.get(pageIndex) === promise) cardLoads.delete(pageIndex); }
}
async function show() {
  stop(); const token = ++revision;
  $('dots').textContent = `${index + 1} / ${cards.length}`;
  $('progress').style.width = `${(index + 1) / cards.length * 100}%`;
  $('text').value = typeof cards[index] === 'string' ? cards[index] : '';
  $('status').textContent = typeof cards[index] === 'string'
    ? cards[index].trim() ? 'Bấm nút loa và cùng đọc theo nhé.' : 'Chữ nằm trong ảnh? Mở tùy chỉnh và nhập lời đọc cho thẻ này.'
    : 'Đang chuẩn bị lời đọc cho thẻ này…';
  controls(); $('canvas').hidden = true; renderTask?.cancel();
  const textReady = loadCardText(index).then(() => {
    if (token !== revision) return;
    $('text').value = cards[index] || '';
    $('status').textContent = cards[index]?.trim() ? 'Bấm nút loa và cùng đọc theo nhé.' : 'Chữ nằm trong ảnh? Mở tùy chỉnh và nhập lời đọc cho thẻ này.';
    controls();
  }).catch(() => {
    if (token === revision) $('status').textContent = 'Không lấy được lời đọc. Bấm Tải lại bài để thử lại.';
  });
  renderQueue = renderQueue.catch(() => {}).then(async () => {
    if (token !== revision) return;
    try {
      const page = await doc.getPage(index + 1);
      if (token !== revision) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1500 / Math.max(base.width, base.height)) });
      const canvas = $('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
      renderTask = page.render({ canvasContext: canvas.getContext('2d'), viewport });
      await renderTask.promise;
      if (token === revision) { canvas.hidden = false; renderTask = null; }
    } catch (error) {
      if (token === revision && error.name !== 'RenderingCancelledException') $('status').textContent = 'Không hiển thị được trang. Bấm Tải lại bài để thử lại.';
    }
  });
  await Promise.all([renderQueue, textReady]);
}
async function openLesson(id, file = null) {
  if (busy) return;
  busy = true; stop(); revision++; renderTask?.cancel(); await renderQueue.catch(() => {});
  const previous = current;
  current = file ? { id: 'temporary', title: file.name + ' · Bài tạm', temporary: true, file } : lessons.find(item => item.id === id);
  if (!current) { current = previous; busy = false; controls(); return; }
  controls(); $('canvas').hidden = true; $('status').textContent = 'Đang mở bài học…';
  let pending;
  try {
    const textsReady = current.texts
      ? fetch(new URL(current.texts, document.baseURI), { cache: 'no-cache' }).then(async response => {
          if (!response.ok) throw new Error('texts');
          const texts = await response.json();
          if (!texts || Array.isArray(texts) || typeof texts !== 'object' || Object.values(texts).some(value => typeof value !== 'string')) throw new Error('texts');
          return texts;
        })
      : Promise.resolve({});
    const source = current.temporary
      ? { data: await current.file.arrayBuffer() }
      : { url: new URL(current.pdf, document.baseURI).href };
    pending = await pdfjs.getDocument({
      ...source,
      disableAutoFetch: true,
      useSystemFonts: true
    }).promise;
    if (pending.numPages > 300) throw new Error('too-many');
    const nextOverrides = await textsReady;
    const pageCount = pending.numPages;
    await doc?.destroy(); doc = pending; pending = null; overrides = nextOverrides;
    const local = readLocal();
    cards = Array.from({ length: pageCount }, (_, pageIndex) => {
      const pageNo = pageIndex + 1;
      return typeof local?.[pageNo] === 'string' ? local[pageNo] : overrides[pageNo];
    });
    index = 0; cardLoads.clear();
    $('library').querySelector('[data-temporary]')?.remove();
    if (current.temporary) { const option = new Option(current.title, ''); option.disabled = true; option.dataset.temporary = 'true'; $('library').add(option); }
    $('library').value = current.temporary ? '' : current.id;
    $('filename').textContent = current.title;
    $('pdf-link').hidden = !!current.temporary;
    if (current.pdf) $('pdf-link').href = current.pdf; else $('pdf-link').removeAttribute('href');
    $('storage-note').textContent = current.temporary ? 'Bài tạm: PDF và lời sửa chỉ nằm trong bộ nhớ, không tải lên máy chủ và không lưu vào thư viện. Chọn bài khác hoặc tải lại trang sẽ bỏ bài tạm. PDF chỉ có ảnh cần nhập lời đọc thủ công.' : 'Lời sửa được lưu riêng cho từng bài trên trình duyệt này. Để dùng trên mọi thiết bị, tải lời đọc, đặt vào thư mục bài học theo hướng dẫn README rồi cập nhật website. PDF chỉ có ảnh cần nhập lời đọc thủ công.';
    busy = false; await show();
  } catch (error) {
    await pending?.destroy(); current = previous;
    $('library').value = current?.temporary ? '' : current?.id || '';
    busy = false;
    if (doc) await show();
    $('status').textContent = error.name === 'PasswordException' ? 'PDF có mật khẩu. Hãy dùng bản không có mật khẩu.' : error.message === 'texts' ? 'Không đọc được file lời đọc. Kiểm tra đường dẫn và nội dung JSON.' : error.message === 'too-many' ? 'Hãy chia bài thành PDF tối đa 300 trang.' : 'Không mở được PDF. Hãy chọn file PDF hợp lệ hoặc kiểm tra đường dẫn bài học. Bài đang học được giữ nguyên.';
  } finally { busy = false; controls(); }
}
function loadVoices() {
  const selected = $('voice').value || $('voice').dataset.saved || '';
  voices = synth ? synth.getVoices()
    .filter(v => /^en/i.test(v.lang))
    .sort((a, b) => voicePriority(b) - voicePriority(a) || a.name.localeCompare(b.name)) : [];
  $('voice').replaceChildren();
  if (!voices.length) {
    $('voice').add(new Option('Tiếng Anh mặc định', ''));
  } else {
    $('voice').add(new Option('Tự động chọn giọng tốt nhất', ''));
  }
  voices.forEach(v => {
    const quality = voicePriority(v) >= 3 ? ' · Tự nhiên' : v.localService ? ' · Cục bộ' : '';
    $('voice').add(new Option(`${v.name}${quality} (${v.lang})`, v.voiceURI));
  });
  if (voices.some(v => v.voiceURI === selected)) {
    $('voice').value = selected;
    delete $('voice').dataset.saved;
  }
}
function voicePriority(voice) {
  const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  let score = voice.localService ? 1 : 0;
  if (/natural|neural|online|enhanced|premium/.test(name)) score += 3;
  if (/google us english|samantha|ava|aria|jenny|sonia|emma|daniel/.test(name)) score += 2;
  if (/en-us/.test(voice.lang.toLowerCase())) score += 1;
  return score;
}
function loadSpeechPreferences() {
  try {
    const preferences = JSON.parse(localStorage.getItem('english-cards:speech') || '{}');
    if ([0.7, 0.9, 1].includes(Number(preferences.rate))) $('rate').value = String(preferences.rate);
    if ([0.9, 1, 1.1].includes(Number(preferences.pitch))) $('pitch').value = String(preferences.pitch);
    if (typeof preferences.voiceURI === 'string') $('voice').dataset.saved = preferences.voiceURI;
  } catch {}
}
function saveSpeechPreferences() {
  try {
    localStorage.setItem('english-cards:speech', JSON.stringify({
      voiceURI: $('voice').value,
      rate: Number($('rate').value),
      pitch: Number($('pitch').value)
    }));
  } catch {}
}
function speak() {
  if (!synth || busy || !doc) return;
  if (!cards[index]?.trim()) {
    const settings = document.querySelector('.settings')?.parentElement;
    if (settings instanceof HTMLDetailsElement) settings.open = true;
    $('text').focus();
    $('status').textContent = 'Thẻ này chưa có lời đọc. Nhập từ hoặc câu tiếng Anh trong ô bên dưới rồi nhấn loa lại.';
    return;
  }
  stop(); const token = speechVersion;
  const text = cards[index].replace(/\s+/g, ' ').trim();
  const utterance = new SpeechSynthesisUtterance(text);
  activeUtterance = utterance;
  utterance.lang = 'en-US';
  utterance.rate = Number($('rate').value);
  utterance.pitch = Number($('pitch').value);
  utterance.volume = 1;
  const selectedURI = $('voice').value;
  const voice = voices.find(v => v.voiceURI === selectedURI) || voices.find(v => voicePriority(v) >= 3) || voices[0];
  if (voice) utterance.voice = voice;
  utterance.onstart = () => { if (token === speechVersion) $('speak').querySelector('span').textContent = 'Đang đọc…'; };
  utterance.onend = () => { if (token === speechVersion) { activeUtterance = null; $('speak').querySelector('span').textContent = 'Nghe lại'; } };
  utterance.onerror = e => { if (token === speechVersion && !['interrupted', 'canceled'].includes(e.error)) { stop(); $('status').textContent = 'Chưa phát được âm thanh. Hãy chọn giọng khác hoặc thử trình duyệt khác.'; } };
  if (synth.paused) synth.resume();
  synth.speak(utterance);
}
function move(delta) { if (!busy && doc) { index = Math.max(0, Math.min(cards.length - 1, index + delta)); show(); } }
function randomCard() {
  if (busy || !doc || cards.length < 2) return;
  let nextIndex = index;
  while (nextIndex === index) nextIndex = Math.floor(Math.random() * cards.length);
  index = nextIndex;
  show();
}
function moveNext() {
  if (busy || !doc) return;
  if (index === cards.length - 1) { index = 0; show(); }
  else move(1);
}
$('library').onchange = e => openLesson(e.target.value);
$('retry').onclick = () => current && openLesson(current.id, current.file);
$('upload').onclick = () => $('pdf-file').click();
$('pdf-file').onchange = async () => {
  const file = $('pdf-file').files[0];
  $('pdf-file').value = '';
  if (!file || busy) return;
  if (file.size > 30 * 1024 * 1024) { $('status').textContent = 'Hãy chọn PDF không quá 30 MB.'; return; }
  await openLesson(null, file);
};
$('prev').onclick = () => move(-1); $('next').onclick = moveNext; $('random').onclick = randomCard; $('speak').onclick = speak;
$('voice').onchange = saveSpeechPreferences;
$('rate').onchange = saveSpeechPreferences;
$('pitch').onchange = saveSpeechPreferences;
$('text').oninput = () => {
  cards[index] = $('text').value; controls();
  if (current.temporary) { $('status').textContent = 'Lời đọc chỉ được giữ trong bài tạm này, không lưu trên trình duyệt.'; return; }
  try { const edits = readLocal() || {}; edits[index + 1] = cards[index]; localStorage.setItem(key(), JSON.stringify(edits)); $('status').textContent = 'Đã lưu lời đọc trên trình duyệt này. Tải lời đọc để lưu vào project.'; }
  catch { $('status').textContent = 'Trình duyệt không lưu được. Hãy tải lời đọc trước khi đóng trang.'; }
};
$('export').onclick = async () => {
  if (busy || !doc) return;
  busy = true; controls(); $('status').textContent = 'Đang chuẩn bị toàn bộ lời đọc…';
  try {
    await Promise.all(Array.from({ length: cards.length }, (_, pageIndex) => loadCardText(pageIndex)));
    const blob = new Blob([JSON.stringify(Object.fromEntries(cards.map((text, i) => [i + 1, text])), null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = `${current.id}-texts.json`; link.hidden = true;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('status').textContent = 'Đã tải file lời đọc.';
  } catch {
    $('status').textContent = 'Không tải được toàn bộ lời đọc. Hãy thử lại.';
  } finally { busy = false; controls(); }
};
document.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY|A/.test(e.target.tagName)) return;
  if (e.key === 'ArrowLeft') move(-1); if (e.key === 'ArrowRight') move(1);
  if (e.code === 'Space') { e.preventDefault(); speak(); }
});
window.addEventListener('pagehide', stop); synth?.addEventListener('voiceschanged', loadVoices);
loadSpeechPreferences(); loadVoices(); controls();
try {
  const response = await fetch('./lessons.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error('catalog');
  lessons = await response.json();
  if (!Array.isArray(lessons) || !lessons.length || lessons.some(l => !l.id || !l.title || !l.pdf) || new Set(lessons.map(l => l.id)).size !== lessons.length) throw new Error('catalog');
  lessons = lessons.slice().reverse();
  lessons.forEach(l => $('library').add(new Option(l.title, l.id)));
  await openLesson(lessons[0].id);
} catch { $('status').textContent = 'Không đọc được thư viện. Kiểm tra lessons.json và mở trang qua web server.'; }
