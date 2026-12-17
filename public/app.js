const API_BASE = 'https://x-gif-api.suyi-tools-9527.workers.dev';
const $ = id => document.getElementById(id);
let sourceBlob, sourceURL, gifURL, mediaItems = [], busy = false, controller;
const log = (event, details = '') => console.info(`[X GIF] ${event}`, details);
const message = (text, error = false) => { $('status').textContent = text; $('status').classList.toggle('error', error); };
const size = bytes => `${(bytes / 1048576).toFixed(2)} MB`;
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function eventOnce(element, event, signal, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const done = error => { clearTimeout(timer); element.removeEventListener(event, ok); element.removeEventListener('error', fail); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(); };
    const ok = () => done(), fail = () => done(new Error('视频解码失败，请换用浏览器支持的 MP4 文件'));
    const abort = () => done(new DOMException('已取消', 'AbortError'));
    const timer = setTimeout(() => done(new Error('读取视频超时')), timeout);
    element.addEventListener(event, ok, { once: true }); element.addEventListener('error', fail, { once: true });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}
async function loadBlob(blob, original = '') {
  if (!blob.size || blob.size > 100 * 1048576) throw new Error('请选择 100 MB 以内的视频');
  const url = URL.createObjectURL(blob), video = $('video');
  const ready = eventOnce(video, 'loadedmetadata'); video.src = url;
  try { await ready; } catch (error) { URL.revokeObjectURL(url); throw error; }
  if (!Number.isFinite(video.duration) || !video.videoWidth) { URL.revokeObjectURL(url); throw new Error('无法读取该视频的时长或尺寸'); }
  if (sourceURL) URL.revokeObjectURL(sourceURL);
  sourceURL = url; sourceBlob = blob;
  $('editor').hidden = false; $('start').value = 0; $('start').max = video.duration;
  $('duration').value = Math.min(5, video.duration).toFixed(2);
  $('info').textContent = `${video.videoWidth} × ${video.videoHeight} · ${video.duration.toFixed(1)} 秒 · ${size(blob.size)}`;
  $('original').hidden = !original; if (original) $('original').href = original;
  $('result').hidden = true; message('视频已载入，可以下载 MP4 或生成 GIF'); log('video.loaded', { bytes: blob.size, duration: video.duration });
}
async function fetchVideo(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('请使用 HTTPS 视频地址');
  message('正在获取视频…');
  let response;
  const target = parsed.hostname === 'video.twimg.com' ? `${API_BASE}/api/video?url=${encodeURIComponent(parsed.href)}` : parsed.href;
  try { response = await fetch(target, { signal: AbortSignal.timeout(90000), credentials: 'omit' }); }
  catch { throw new Error('无法下载视频：请检查网络及地址是否允许跨域，也可先下载 MP4 再从本地选择'); }
  if (!response.ok) { const detail = await response.json().catch(() => ({})); throw new Error(detail.error || `视频下载失败（${response.status}）`); }
  if (Number(response.headers.get('Content-Length')) > 100 * 1048576) throw new Error('视频超过 100 MB，请先裁剪');
  const reader = response.body.getReader(), chunks = []; let total = 0;
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > 100 * 1048576) { await reader.cancel(); throw new Error('视频超过 100 MB，请先裁剪'); } chunks.push(value); }
  } finally { reader.releaseLock(); }
  await loadBlob(new Blob(chunks, { type: 'video/mp4' }), parsed.href);
}
function lock(value) {
  busy = value;
  for (const id of ['parse', 'file', 'media', 'convert', 'start', 'duration', 'width', 'fps']) $(id).disabled = value;
}
$('parse-form').addEventListener('submit', async event => {
  event.preventDefault(); if (busy) return; lock(true); $('choices').hidden = true;
  try {
    const text = $('url').value.trim(), match = text.match(/https?:\/\/[^\s，。]+/i);
    const url = new URL(match ? match[0] : text);
    if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'm.x.com'].includes(url.hostname)) {
      if (!url.pathname.toLowerCase().endsWith('.mp4')) throw new Error('请输入 X / Twitter 推文链接或 MP4 直链');
      await fetchVideo(url.href); return;
    }
    const id = url.pathname.match(/\/status\/(\d+)/)?.[1];
    if (!id) throw new Error('链接中没有找到推文编号');
    message('正在解析推文…'); log('parse.start', id);
    const data = await Promise.any([
      fetch(`${API_BASE}/api/parse?id=${id}`, { signal: AbortSignal.timeout(25000), credentials: 'omit' }),
      fetch(`https://api.fxtwitter.com/status/${id}`, { signal: AbortSignal.timeout(25000), credentials: 'omit' })
    ].map(async pending => {
      const response = await pending;
      if (!response.ok) throw new Error(`解析服务返回 ${response.status}`);
      const result = await response.json();
      if (!result.tweet) throw new Error('没有找到公开推文');
      return result;
    })).catch(() => { throw new Error('解析失败，请检查网络或稍后重试'); });
    mediaItems = (data.tweet?.media?.videos || []).map(item => {
      const variants = (item.formats || item.variants || []).filter(v => v.url && (v.container === 'mp4' || v.content_type === 'video/mp4')).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      return { ...item, url: variants[0]?.url || item.url };
    }).filter(item => { try { const u = new URL(item.url); return u.protocol === 'https:' && u.hostname === 'video.twimg.com'; } catch { return false; } });
    if (!mediaItems.length) throw new Error('没有找到公开的视频或 GIF，私密及已删除推文不支持');
    $('media').replaceChildren(...mediaItems.map((item, index) => new Option(`视频 ${index + 1} · ${item.width || '?'} × ${item.height || '?'}`, index)));
    $('original').href = mediaItems[0].url; $('original').hidden = false; $('editor').hidden = false;
    $('choices').hidden = mediaItems.length < 2;
    await fetchVideo(mediaItems[0].url);
  } catch (error) { log('parse.error', error); message(error.message || '解析失败，请检查网络后重试', true); }
  finally { lock(false); }
});
$('media').addEventListener('change', async () => {
  lock(true); try { await fetchVideo(mediaItems[Number($('media').value)].url); } catch (error) { message(error.message, true); } finally { lock(false); }
});
$('file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file || busy) return;
  lock(true); $('choices').hidden = true;
  try { await loadBlob(file); } catch (error) { message(error.message, true); } finally { lock(false); event.target.value = ''; }
});
$('save-mp4').addEventListener('click', () => { if (sourceBlob) download(sourceBlob, sourceBlob.type === 'video/mp4' ? 'x-video.mp4' : 'video.' + (sourceBlob.type.split('/')[1] || 'mp4')); });
$('cancel').addEventListener('click', () => controller?.abort());
$('convert').addEventListener('click', async () => {
  if (!sourceBlob || busy) return;
  const start = Number($('start').value), requested = Number($('duration').value), fps = Number($('fps').value);
  if (!Number.isFinite(start) || start < 0 || start >= $('video').duration || !Number.isFinite(requested) || requested <= 0 || requested > 20) { message('请填写有效起点，转换时长为 0.1 到 20 秒', true); return; }
  lock(true); controller = new AbortController(); const signal = controller.signal;
  $('cancel').hidden = false; $('progress').hidden = false; $('progress').value = 0; $('result').hidden = true;
  const status = $('conversion-status'); status.classList.remove('error');
  let encoder, decoder;
  try {
    if (typeof GIF === 'undefined') throw new Error('GIF 编码器未加载，请刷新页面');
    decoder = document.createElement('video'); decoder.muted = true; decoder.playsInline = true; decoder.preload = 'auto';
    const ready = eventOnce(decoder, 'loadeddata', signal); decoder.src = sourceURL; decoder.load(); await ready;
    const duration = Math.min(requested, decoder.duration - start), width = Math.min(Number($('width').value), decoder.videoWidth), height = Math.max(1, Math.round(decoder.videoHeight * width / decoder.videoWidth));
    const frames = Math.ceil(duration * fps);
    if (width * height * frames > 75000000) throw new Error('当前片段过大，请缩短时长、降低宽度或帧率');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    encoder = new GIF({ workers: 2, quality: 10, width, height, workerScript: new URL('vendor/gif.worker.js', location.href).href, repeat: 0, background: '#ffffff' });
    log('convert.start', { start, duration, width, height, frames }); $('video').pause();
    for (let index = 0; index < frames; index++) {
      if (signal.aborted) throw new DOMException('已取消', 'AbortError');
      const time = start + index / fps;
      if (Math.abs(decoder.currentTime - time) > 0.00001) { const sought = eventOnce(decoder, 'seeked', signal); decoder.currentTime = time; await sought; }
      context.fillStyle = '#fff'; context.fillRect(0, 0, width, height); context.drawImage(decoder, 0, 0, width, height);
      encoder.addFrame(context, { copy: true, delay: Math.max(10, Math.round(Math.min(1 / fps, duration - index / fps) * 1000)) });
      $('progress').value = (index + 1) / frames * 55; status.textContent = `读取画面 ${index + 1} / ${frames}`;
    }
    const blob = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => { if (settled) return; settled = true; signal.removeEventListener('abort', stop); encoder.abort(); reject(new Error('编码超时，请缩短片段后重试')); }, 120000);
      const stop = () => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener('abort', stop); encoder.abort(); reject(new DOMException('已取消', 'AbortError')); };
      signal.addEventListener('abort', stop, { once: true });
      encoder.on('progress', value => { $('progress').value = 55 + value * 45; status.textContent = `编码 GIF ${Math.round(value * 100)}%`; });
      encoder.on('finished', result => { if (settled) return; settled = true; clearTimeout(timer); signal.removeEventListener('abort', stop); resolve(result); });
      if (signal.aborted) stop(); else encoder.render();
    });
    if (gifURL) URL.revokeObjectURL(gifURL); gifURL = URL.createObjectURL(blob);
    $('gif').src = gifURL; $('save-gif').href = gifURL; $('gif-info').textContent = `${width} × ${height} · ${size(blob.size)}`;
    $('result').hidden = false; status.textContent = '转换完成，点击下方下载 GIF'; $('progress').value = 100; log('convert.done', { bytes: blob.size });
  } catch (error) { encoder?.abort(); status.textContent = error.name === 'AbortError' ? '已取消转换' : error.message; status.classList.toggle('error', error.name !== 'AbortError'); log('convert.end', error.message); }
  finally { for (const worker of [...(encoder?.freeWorkers || []), ...(encoder?.activeWorkers || [])]) worker.terminate(); if (decoder) { decoder.removeAttribute('src'); decoder.load(); } $('cancel').hidden = true; lock(false); }
});
