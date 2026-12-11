// 年度听歌报告·未删减版 —— 网易云音乐数据导出
//
// 网易云没有官方的「导出听歌记录」，但网页版登录后能查到月度听歌报告、月榜、单曲回忆坐标。
// 这个脚本把这些查出来，存成一个 netease-bundle.json，交给 ulr.py ingest。
//
// 用法（人）：电脑浏览器打开 https://music.163.com ，登录 → 按 F12（Mac：⌥⌘I）打开「控制台」
//            → 把整个文件粘贴进去 → 回车。大约 1～2 分钟，跑完浏览器会下载 netease-bundle.json。
//            想导出往年：先输入 window.ULR_YEAR = 2025 回车，再粘贴本脚本。
// 用法（Agent）：在已登录的 music.163.com 页面里执行本文件内容，再执行
//            await ulrFetchNetease({ download: false })  → 返回 bundle 对象（自己存成文件）。
//
// 只读：只调用查询接口（账号、听歌报告、排行、歌单详情、歌曲详情），不播放、不点红心、不改任何设置。
// 生成的文件里有你的账号 ID 和完整听歌数据，只给自己用，不要公开上传。
(() => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const log = (...a) => console.log('%c[未删减版]', 'color:#F4B620;font-weight:bold', ...a);
  const pad = n => String(n).padStart(2, '0');

  async function ulrFetchNetease(opts = {}) {
    if (!/(^|\.)music\.163\.com$/.test(location.hostname)) throw new Error('请在 https://music.163.com 页面里运行');
    const now = new Date();
    const YEAR = Number(opts.year || window.ULR_YEAR) || (now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1);
    const csrf = (document.cookie.match(/__csrf=([^;]+)/) || [])[1] || '';
    const progress = opts.onProgress || log;

    async function api(path, params = {}, method = 'POST') {
      await sleep(opts.gap ?? 150);   // 别打太快
      const url = path + (path.includes('?') ? '&' : '?') + 'csrf_token=' + csrf;
      const init = { method, credentials: 'include', headers: { 'content-type': 'application/x-www-form-urlencoded' } };
      if (method === 'POST') init.body = new URLSearchParams(params).toString();
      const r = await fetch(url, init);
      const t = await r.text();
      try { return JSON.parse(t); } catch (e) { return { code: r.status, raw: t.slice(0, 200) }; }
    }
    const data = o => (o && o.data !== undefined ? o.data : o);

    // 1. 账号
    const acc = await api('/api/nuser/account/get', {}, 'GET');
    const uid = acc && acc.profile && acc.profile.userId;
    if (!uid) throw new Error('没登录：先在这个页面右上角登录网易云，再重新运行');
    const detail = await api('/api/v1/user/detail/' + uid, {}, 'GET');
    const prof = (detail && detail.profile) || acc.profile;
    progress(`账号：${prof.nickname}，导出 ${YEAR} 年`);

    // 2. 每月听歌报告 + 月榜（已经过完的月份）
    const monthlyReports = {}, monthlySongRanks = {}, agg = new Map();
    const cur = now.getFullYear() === YEAR ? now.getMonth() + 1 : 13;   // 当月还没过完，用实时报告
    for (let m = 1; m < Math.min(cur, 13); m++) {
      const last = new Date(YEAR, m, 0).getDate();
      const endTime = String(Date.parse(`${YEAR}-${pad(m)}-${pad(last)}T00:00:00+08:00`));
      const ym = `${YEAR}-${pad(m)}`;
      const rep = data(await api('/api/content/activity/listen/data/report', { type: 'month', endTime }));
      const rnk = data(await api('/api/content/activity/listen/data/song/play/rank', { type: 'month', endTime }));
      monthlyReports[ym] = rep; monthlySongRanks[ym] = rnk;
      for (const it of (rnk && rnk.songItems) || []) {
        const p = agg.get(it.songId) || { songId: it.songId, n: 0 };
        p.n += it.playCount || 0; agg.set(it.songId, p);
      }
      const mins = rep && rep.listenTimeBlock ? rep.listenTimeBlock.playDuration : '无数据';
      progress(`${ym}：${mins} 分钟，月榜第一 ${(rnk && rnk.songItems && rnk.songItems[0] && rnk.songItems[0].songName) || '—'}`);
    }
    let realtimeMonth = null, lastWeekRep = null, lastWeekRank = null;
    if (cur <= 12) {
      realtimeMonth = data(await api('/api/content/activity/listen/data/realtime/report', { type: 'month' }));
      lastWeekRep = data(await api('/api/content/activity/listen/data/report', { type: 'week' }));
      lastWeekRank = data(await api('/api/content/activity/listen/data/song/play/rank', { type: 'week' }));
      for (const it of (lastWeekRank && lastWeekRank.songItems) || []) {
        const p = agg.get(it.songId) || { songId: it.songId, n: 0 };
        p.n += it.playCount || 0; agg.set(it.songId, p);
      }
    }

    // 3. 历史总榜、往年总时长
    const playRecordAll = await api('/api/v1/play/record?uid=' + uid + '&type=0', {}, 'GET');
    const yearReport = await api('/api/content/activity/listen/data/year/report', {});

    // 4. 回忆坐标：今年最常听的 25 首 + 历史总榜前 10
    const cand = [...agg.values()].sort((a, b) => b.n - a.n).slice(0, 25).map(x => String(x.songId));
    for (const x of ((playRecordAll && playRecordAll.allData) || []).slice(0, 10)) cand.push(String(x.song.id));
    const songMemories = {};
    for (const id of [...new Set(cand)]) {
      songMemories[id] = data(await api('/api/content/activity/music/first/listen/info', { songId: id }));
    }
    progress(`回忆坐标 ${Object.keys(songMemories).length} 首`);

    // 5. 红心歌单（每首歌加红心的时间）+ 今年红心的歌名
    let likedPlaylist = null; const songsMeta = {};
    const pls = await api('/api/user/playlist', { uid, limit: 30, offset: 0 });
    const liked = ((pls && pls.playlist) || []).find(p => p.specialType === 5) || ((pls && pls.playlist) || [])[0];
    if (liked) {
      const d = await api('/api/v6/playlist/detail', { id: liked.id, n: 100000, s: 0 });
      const pl = (d && d.playlist) || {};
      likedPlaylist = { id: pl.id, name: pl.name, trackCount: pl.trackCount, createTime: pl.createTime, updateTime: pl.updateTime,
        trackIds: (pl.trackIds || []).map(t => ({ id: t.id, at: t.at })) };
      const y0 = Date.parse(`${YEAR}-01-01T00:00:00+08:00`), y1 = Date.parse(`${YEAR + 1}-01-01T00:00:00+08:00`);
      const ids = likedPlaylist.trackIds.filter(t => t.at >= y0 && t.at < y1).map(t => t.id);
      for (let i = 0; i < ids.length; i += 300) {
        const r = await api('/api/v3/song/detail', { c: JSON.stringify(ids.slice(i, i + 300).map(id => ({ id }))) });
        for (const s of (r && r.songs) || []) {
          songsMeta[String(s.id)] = { name: s.name, artists: (s.ar || []).map(a => a.name), album: (s.al || {}).name, duration_ms: s.dt };
        }
      }
      progress(`红心 ${likedPlaylist.trackIds.length} 首，其中今年 ${ids.length} 首`);
    }

    const bundle = {
      kind: 'ulr.netease-bundle', version: 1, year: YEAR, fetchedAt: new Date().toISOString(),
      user: { profile: { nickname: prof.nickname, createTime: prof.createTime || null }, listenSongs: detail && detail.listenSongs },
      monthlyReports, monthlySongRanks, realtimeMonth, lastWeekRep, lastWeekRank,
      songMemories, playRecordAll, likedPlaylist, songsMeta, yearReport,
    };
    if (opts.download !== false) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: 'application/json' }));
      a.download = 'netease-bundle.json'; document.body.appendChild(a); a.click(); a.remove();
      progress('✓ 已下载 netease-bundle.json —— 把它交给你的 Agent，或者：python3 ulr.py ingest netease-bundle.json --out 我的报告');
    }
    return bundle;
  }

  window.ulrFetchNetease = ulrFetchNetease;
  if (!window.ULR_NO_AUTORUN) ulrFetchNetease().catch(e => { log('✗', e.message); alert('导出失败：' + e.message); });
})();
