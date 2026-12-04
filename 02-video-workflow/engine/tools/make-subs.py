#!/usr/bin/env python3
"""按定稿文本的分行输出 {t, end, text} 字幕，时码取逐字 JSON。"""
import argparse
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
import unicodedata


def normalize(text):
    return ''.join(char for char in unicodedata.normalize('NFKC', text).casefold()
                   if char.isalnum())


def build_subs(segments, lines):
    ticks = [(char, start, end) for segment in segments
             for text, start, end in segment['chars'] for char in normalize(text)]
    spoken = ''.join(char for char, _, _ in ticks)
    keys = [normalize(line) for line in lines]
    transcript = ''.join(keys)
    if not transcript or not spoken:
        raise ValueError('口播文本或逐字时码为空')

    matches = [None] * len(transcript)
    if spoken == transcript:
        matches = list(range(len(transcript)))
    else:
        alignment = SequenceMatcher(None, transcript, spoken, autojunk=False)
        if alignment.ratio() < .85:
            raise ValueError('文本和逐字稿差异太大，请使用同一版口播')
        for kind, left, right, start, end in alignment.get_opcodes():
            if kind == 'equal':
                matches[left:right] = range(start, end)
            elif kind == 'replace' and right - left == end - start <= 3:
                matches[left:right] = range(start, end)

    subs = []
    offset = 0
    for line, key in zip(lines, keys):
        indexes = [index for index in matches[offset:offset + len(key)] if index is not None]
        offset += len(key)
        if len(indexes) < max(1, len(key) * .7):
            raise ValueError(f'这行无法与逐字时码对齐：{line}')
        _, start, _ = ticks[indexes[0]]
        _, _, end = ticks[indexes[-1]]
        subs.append(dict(t=start, end=end, text=line))

    for current, following in zip(subs, subs[1:]):
        current['end'] = min(current['end'], following['t'])
    if any(sub['t'] >= sub['end'] for sub in subs):
        raise ValueError('字幕时间重叠或为空，请核对分行与逐字时码')
    return subs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('words', type=Path, help='含 chars 的逐字 JSON')
    parser.add_argument('transcript', type=Path, help='每行一条字幕的 UTF-8 文本')
    args = parser.parse_args()
    segments = json.loads(args.words.read_text(encoding='utf-8-sig'))
    lines = [line.strip() for line in args.transcript.read_text(encoding='utf-8-sig').splitlines()
             if normalize(line) and not re.match(r'^\s*#{1,6}\s', line)]
    try:
        print(json.dumps(build_subs(segments, lines), ensure_ascii=False, indent=2))
    except (KeyError, TypeError, ValueError) as error:
        parser.error(str(error))


if __name__ == '__main__':
    main()
