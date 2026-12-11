#!/usr/bin/env python3
"""年度听歌报告·未删减版 —— 命令行入口。只用 Python 3.9+ 标准库。

  python3 ulr.py ingest <导出文件或文件夹> --out <工作目录> [--platform auto] [--year 2026] [--tz +08:00]
  python3 ulr.py names  <工作目录> --current 现在的网名 [--old 旧网名:2020-2023 ...]
  python3 ulr.py analyze <工作目录>
  python3 ulr.py story   <工作目录>
  python3 ulr.py check   <工作目录>
  python3 ulr.py voice   <工作目录> [--engine auto|qwen|edge|say|none] [--only A01,B03] [--force]
  python3 ulr.py covers  <工作目录> [--online]
  python3 ulr.py build   <工作目录> [--ratio 3:4|9:16]
  python3 ulr.py preview <工作目录>
  python3 ulr.py all     <导出文件或文件夹> --out <工作目录>      # ingest→analyze→story→check→build 一口气跑完
  python3 ulr.py demo    --out <工作目录>                         # 用合成数据试跑整套

每一步都会打印「下一步」。看到 ✗ 就停下，按提示处理，不要跳过。
"""
import argparse, datetime as dt, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from ulr.common import UlrError, load, save, parse_tz  # noqa: E402


def _year_default():
    t = dt.date.today()
    return t.year if t.month >= 6 else t.year - 1


def cmd_ingest(a):
    from ulr import ingest
    mapping = dict(kv.split('=', 1) for kv in a.map.split(',')) if a.map else None
    as_of = dt.date.fromisoformat(a.asof) if getattr(a, 'asof', None) else None
    L = ingest.run(a.src, a.platform, a.year, parse_tz(a.tz), mapping, a.utc, as_of)
    out = Path(a.out)
    save(out / 'listening.json', L)
    d = L['daily_minutes']
    print(f"✓ 读入 {L['source']['platform_name']}：{L['range']['start']} → {L['range']['end']}，"
          f"{len(d)} 天逐日记录，{len(L['tracks'])} 首歌，红心 {len(L['likes'])} 条")
    for n in L['source'].get('notes') or []:
        print('  ·', n)
    print(f'下一步：问用户现在的网名和用过的旧网名（有彩蛋用），然后\n  python3 ulr.py names {out} --current "现在的网名" --old "旧网名:2020-2023"\n'
          f'  不想填就直接：python3 ulr.py analyze {out}')


def cmd_names(a):
    p = Path(a.work) / 'listening.json'
    L = load(p)
    names = []
    if a.current:
        names.append(dict(name=a.current, current=True))
    for o in a.old or []:
        nm, _, span = o.partition(':')
        names.append(dict(name=nm, current=False, span=span or None))
    L['user']['names'] = names
    if a.current:
        L['user']['nickname'] = a.current
    save(p, L)
    print(f'✓ 记下 {len(names)} 个网名')
    print(f'下一步：python3 ulr.py analyze {a.work}')


def cmd_analyze(a):
    from ulr import analyze
    from ulr import digest
    F = analyze.run(load(Path(a.work) / 'listening.json'))
    save(Path(a.work) / 'facts.json', F)
    yd = digest.write(Path(a.work), F, F['digest_toc'])
    ok = [k for k, v in F['modules'].items() if v['ok']]
    miss = {k: v['why'] for k, v in F['modules'].items() if not v['ok']}
    print(f"✓ 算出 {len(F['facts'])} 条事实；可用章节：{'、'.join(ok)}")
    for k, why in miss.items():
        print(f'  · {k} 跳过：{why}')
    print(f"  默认标签（规则给的）：{'、'.join(l['chapter'] + ' ' + l['name'] for l in F['labels'][:8])}")
    print(f"  今年的明细按月写在 {yd}/（{len(F['digest_toc']) - 1} 个月）：贴标签、写自己的句子前，一个月一个月读，见 SKILL.md 第 6 步")
    if F.get('egg_candidates'):
        print(f"  彩蛋候选 {len(F['egg_candidates'])} 条（story 会自动挑；名字类彩蛋要 Agent 判断，见 SKILL.md 第 5 步）")
    print(f'下一步：python3 ulr.py story {a.work}')


def cmd_story(a):
    from ulr import story
    S = story.run(load(Path(a.work) / 'listening.json'), load(Path(a.work) / 'facts.json'),
                  Path(a.work) / 'picks.json')
    save(Path(a.work) / 'story.json', S)
    (Path(a.work) / 'script.md').write_text(story.to_markdown(S), encoding='utf-8')
    n = sum(1 for b in S['beats'] if not b.get('skip'))
    secs = sum(story.est_secs(b['text']) for b in S['beats'] if not b.get('skip'))
    print(f'✓ 生成 {n} 句口播，约 {secs / 60:.1f} 分钟（未配音时按字数估）。文稿：{Path(a.work) / "script.md"}')
    for w in S.get('warnings') or []:
        print('  ⚠', w)
    print('下一步：通读 script.md。要润色就只改 story.json 里各句的 text，数字和歌名不许动；改完\n'
          f'  python3 ulr.py check {a.work}')


def cmd_check(a):
    from ulr import check
    probs, warns = check.run(load(Path(a.work) / 'story.json'), load(Path(a.work) / 'facts.json'))
    for w in warns:
        print('  ⚠', w)
    if probs:
        for p in probs:
            print('  ✗', p)
        print(f'✗ 有 {len(probs)} 处不过关，改完再跑 check')
        sys.exit(1)
    print('✓ 文稿检查通过：数字、歌名、日期都能在 facts.json 里找到出处')
    print(f'下一步（可选）配音：python3 ulr.py voice {a.work}（自动选声音，见 SKILL.md 第 9 步）\n'
          f'然后：python3 ulr.py build {a.work}')


def cmd_voice(a):
    from ulr import voice
    voice.run(Path(a.work), a.engine, a.voice, a.seeds, a.only, a.force)


def cmd_covers(a):
    from ulr import covers
    songs, index, lines = covers.run(Path(a.work), a.online)
    print(f'封面：片子里讲到的 {len(songs)} 首歌，{len(index)} 首有封面')
    for ln in lines:
        print(ln)
    print(f'下一步：python3 ulr.py build {a.work}')


def cmd_build(a):
    from ulr import build
    out = build.run(Path(a.work), HERE / 'player', a.ratio)
    print(f'✓ 片子页面在 {out}/index.html')
    print(f'下一步：python3 ulr.py preview {a.work}   （浏览器里播放、录屏或点「导出视频」）\n'
          f'  有 Node 和 ffmpeg 的话，可以逐帧导出：node {HERE / "player" / "render.mjs"} {out}')


def cmd_preview(a):
    from ulr import build
    build.serve(Path(a.work) / 'film', a.port)


def cmd_all(a):
    cmd_ingest(a)
    a.work = a.out
    cmd_analyze(a)
    cmd_story(a)
    cmd_check(a)
    a.ratio = getattr(a, 'ratio', '3:4')
    cmd_build(a)


def cmd_demo(a):
    from ulr import demo
    src = demo.make(Path(a.out) / 'demo-export', year=a.year)
    a.src, a.platform, a.map, a.utc = str(src), 'spotify', None, False
    cmd_all(a)


def main(argv=None):
    ap = argparse.ArgumentParser(description='年度听歌报告·未删减版')
    sp = ap.add_subparsers(dest='cmd', required=True)

    def common_ingest(p):
        p.add_argument('src')
        p.add_argument('--out', required=True)
        p.add_argument('--platform', default='auto', choices=['auto', 'netease', 'spotify', 'apple', 'csv', 'manual'])
        p.add_argument('--year', type=int, default=_year_default())
        p.add_argument('--tz', default='+08:00', help='听歌所在时区，默认北京时间 +08:00')
        p.add_argument('--map', help='通用表格的列名映射：time=列,title=列,artist=列[,ms=列][,count=列]')
        p.add_argument('--utc', action='store_true', help='通用表格里的时间是 UTC')
        p.add_argument('--asof', help='算到哪天（YYYY-MM-DD）。默认是今天；网易云默认是抓数据那一刻')

    p = sp.add_parser('ingest'); common_ingest(p); p.set_defaults(fn=cmd_ingest)
    p = sp.add_parser('names'); p.add_argument('work'); p.add_argument('--current'); p.add_argument('--old', action='append')
    p.set_defaults(fn=cmd_names)
    for n, f in (('analyze', cmd_analyze), ('story', cmd_story), ('check', cmd_check)):
        p = sp.add_parser(n); p.add_argument('work'); p.set_defaults(fn=f)
    p = sp.add_parser('voice'); p.add_argument('work')
    p.add_argument('--engine', default='auto', choices=['auto', 'qwen', 'edge', 'say', 'none'])
    p.add_argument('--voice', help='edge 用 zh-CN-XiaoxiaoNeural 等；say 用 Tingting')
    p.add_argument('--seeds', default='1,2', help='qwen 每句出几遍（种子列表），听写后挑最准的')
    p.add_argument('--only', help='只重配这几句：A05,C17')
    p.add_argument('--force', action='store_true', help='不用缓存，全部重出'); p.set_defaults(fn=cmd_voice)
    p = sp.add_parser('covers'); p.add_argument('work')
    p.add_argument('--online', action='store_true', help='联网找封面（会把歌名和歌手发给 iTunes 搜索接口）；不加就只用你放在 covers/ 里的图')
    p.set_defaults(fn=cmd_covers)
    p = sp.add_parser('build'); p.add_argument('work'); p.add_argument('--ratio', default='3:4', choices=['3:4', '9:16'])
    p.set_defaults(fn=cmd_build)
    p = sp.add_parser('preview'); p.add_argument('work'); p.add_argument('--port', type=int, default=8765); p.set_defaults(fn=cmd_preview)
    p = sp.add_parser('all'); common_ingest(p); p.add_argument('--ratio', default='3:4', choices=['3:4', '9:16']); p.set_defaults(fn=cmd_all)
    p = sp.add_parser('demo'); p.add_argument('--out', required=True); p.add_argument('--year', type=int, default=_year_default())
    p.add_argument('--tz', default='+08:00'); p.add_argument('--ratio', default='3:4', choices=['3:4', '9:16'])
    p.set_defaults(fn=cmd_demo)
    a = ap.parse_args(argv)
    try:
        a.fn(a)
    except UlrError as e:
        print('✗', e)
        sys.exit(2)


if __name__ == '__main__':
    main()
