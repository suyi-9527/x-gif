const MAX_BYTES = 100 * 1024 * 1024;
const allowedOrigins = new Set(['https://suyi-9527.github.io', 'http://localhost:8080', 'http://127.0.0.1:8080']);
function cors(request) {
  const origin = request.headers.get('Origin');
  return { ...(allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}), 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Expose-Headers': 'Content-Length, Content-Type', 'X-Content-Type-Options': 'nosniff' };
}
function json(request, body, status = 200) {
  return Response.json(body, { status, headers: { ...cors(request), 'Cache-Control': 'no-store' } });
}
function mediaURL(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'video.twimg.com' || url.port || url.username || url.password || !/^\/(?:tweet_video|ext_tw_video|amplify_video)\/[^\s]*\.mp4$/.test(url.pathname)) throw new Error('不支持的视频地址');
  return url;
}
async function proxyVideo(request, input) {
  let target;
  try { target = mediaURL(input); } catch { return json(request, { error: '只允许下载 X 的 MP4 媒体地址' }, 400); }
  const timeout = AbortSignal.timeout(90000);
  const abort = new AbortController();
  const cancel = () => abort.abort();
  request.signal.addEventListener('abort', cancel, { once: true });
  timeout.addEventListener('abort', cancel, { once: true });
  try {
    let upstream;
    for (let attempt = 0; attempt < 4; attempt++) {
      upstream = await fetch(target.href, { redirect: 'manual', signal: abort.signal, headers: { 'Accept': 'video/mp4,*/*;q=0.8' } });
      if (upstream.status >= 300 && upstream.status < 400) {
        const next = upstream.headers.get('Location'); await upstream.body?.cancel();
        if (!next || attempt === 3) return json(request, { error: '上游视频重定向异常' }, 502);
        try { target = mediaURL(new URL(next, target).href); } catch { return json(request, { error: '上游重定向地址不受支持' }, 502); }
      } else break;
    }
    if (!upstream.ok || !upstream.body) { await upstream.body?.cancel(); console.warn('media.upstream', upstream.status); return json(request, { error: `上游视频返回 ${upstream.status}` }, 502); }
    const length = Number(upstream.headers.get('Content-Length'));
    if (length > MAX_BYTES) { await upstream.body.cancel(); return json(request, { error: '视频超过 100 MB' }, 413); }
    const type = upstream.headers.get('Content-Type') || '';
    if (!/^(?:video\/mp4|application\/octet-stream)/i.test(type)) { await upstream.body.cancel(); return json(request, { error: '上游没有返回 MP4 视频' }, 502); }
    const reader = upstream.body.getReader(); let bytes = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) { controller.close(); reader.releaseLock(); request.signal.removeEventListener('abort', cancel); timeout.removeEventListener('abort', cancel); return; }
          bytes += chunk.value.byteLength;
          if (bytes > MAX_BYTES) { await reader.cancel(); abort.abort(); controller.error(new Error('视频超过 100 MB')); return; }
          controller.enqueue(chunk.value);
        } catch (error) { abort.abort(); controller.error(error); }
      },
      cancel(reason) { abort.abort(); return reader.cancel(reason); }
    });
    console.info('media.ready', { status: upstream.status, bytes: length || null });
    return new Response(stream, { headers: { ...cors(request), 'Content-Type': 'video/mp4', 'Content-Disposition': 'attachment; filename="x-video.mp4"', 'Cache-Control': 'public, max-age=3600', ...(length > 0 ? { 'Content-Length': String(length) } : {}) } });
  } catch (error) { abort.abort(); console.error('media.error', error.message); return json(request, { error: '后端获取视频失败，请稍后重试' }, 502); }
}
export default {
  async fetch(request) {
    const origin = request.headers.get('Origin');
    if (origin && !allowedOrigins.has(origin)) return json(request, { error: '不允许的网页来源' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
    if (request.method !== 'GET') return json(request, { error: 'Method not allowed' }, 405);
    const url = new URL(request.url);
    if (url.pathname === '/health') return json(request, { ok: true });
    if (url.pathname === '/api/video') return proxyVideo(request, url.searchParams.get('url') || '');
    if (url.pathname === '/api/parse') {
      const id = url.searchParams.get('id') || '';
      if (!/^\d{10,25}$/.test(id)) return json(request, { error: '无效的推文编号' }, 400);
      const providers = [
        { name: 'fx', url: `https://api.fxtwitter.com/status/${id}` },
        { name: 'vx', url: `https://api.vxtwitter.com/Twitter/status/${id}` }
      ];
      for (const provider of providers) {
        try {
          const upstream = await fetch(provider.url, { signal: AbortSignal.timeout(9000), redirect: 'follow', headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X GIF; public media fetch)' } });
          if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
          let data = await upstream.json();
          if (provider.name === 'vx') {
            if (!data.tweetID) throw new Error('没有找到推文');
            data = { code: 200, tweet: { media: { videos: (data.media_extended || []).filter(item => item.type === 'video' || item.type === 'gif').map(item => ({ url: item.url, width: item.size?.width, height: item.size?.height, type: item.type })) } } };
          }
          if (!data.tweet) throw new Error('没有找到公开推文');
          console.info('parse.done', { id, provider: provider.name });
          return json(request, data);
        } catch (error) { console.warn('parse.provider_failed', provider.name, error.message); }
      }
      return json(request, { error: '解析服务暂不可用或推文无法访问' }, 502);
    }
    return json(request, { error: 'Not found' }, 404);
  }
};
