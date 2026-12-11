"""Thin Qwen3-TTS driver on top of mlx-audio 0.5.7 modules.

Why not just call model.generate()? mlx-audio 0.5.7 differs from the official
`qwen-tts` 0.1.1 reference in two ways that matter for quality:
  * VoiceDesign: official default is non_streaming_mode=True (whole text is
    prefilled); mlx-audio feeds text one token per step (streaming layout).
  * Base ICL clone: mlx-audio forces repetition_penalty >= 1.5 (official 1.05)
    and uses a 64-token penalty window (official: whole history).
This module rebuilds the prompt exactly like
qwen_tts/core/models/modeling_qwen3_tts.py::generate / generate_icl_prompt and
lets every sampling knob be set explicitly. Seeded runs are bit-reproducible
(mx.random.seed before each generation).
"""
from __future__ import annotations

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model
from mlx_audio.utils import load_audio

VD_REPO = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"
BASE_REPO = "mlx-community/Qwen3-TTS-12Hz-1.7B-Base-bf16"
SR = 24000


def load(repo: str):
    return load_model(repo)


def _txt(m, ids):
    return m.talker.text_projection(m.talker.get_text_embeddings()(ids))


def _cod(m, ids):
    return m.talker.get_input_embeddings()(mx.array([ids]))


def _special(m):
    e = _txt(m, mx.array([[m.config.tts_bos_token_id, m.config.tts_eos_token_id,
                            m.config.tts_pad_token_id]]))
    return e[:, 0:1], e[:, 1:2], e[:, 2:3]


def _codec_prefix(m, language: str, spk=None):
    cfg = m.config.talker_config
    lang_id = None
    if language and language.lower() != "auto":
        lang_id = cfg.codec_language_id[language.lower()]
    if lang_id is None:
        pre = [cfg.codec_nothink_id, cfg.codec_think_bos_id, cfg.codec_think_eos_id]
    else:
        pre = [cfg.codec_think_id, cfg.codec_think_bos_id, lang_id, cfg.codec_think_eos_id]
    e0 = _cod(m, pre)
    e1 = _cod(m, [cfg.codec_pad_id, cfg.codec_bos_id])
    if spk is not None:
        return mx.concatenate([e0, spk.astype(e0.dtype).reshape(1, 1, -1), e1], axis=1)
    return mx.concatenate([e0, e1], axis=1)


def load_ref(path: str) -> mx.array:
    return load_audio(path, sample_rate=SR)


def build_inputs(m, text: str, language: str = "chinese", instruct: str | None = None,
                 non_streaming: bool = True, ref_audio: mx.array | None = None,
                 ref_text: str | None = None, ref_codes: mx.array | None = None):
    """Return (input_embeds, trailing_text_hidden, tts_pad_embed, ref_codes)."""
    cfg = m.config.talker_config
    tok = m.tokenizer
    ids = mx.array(tok.encode(
        f"<|im_start|>assistant\n{text}<|im_end|>\n<|im_start|>assistant\n"))[None]
    bos, eos, pad = _special(m)
    parts = []
    if instruct:
        parts.append(_txt(m, mx.array(tok.encode(
            f"<|im_start|>user\n{instruct}<|im_end|>\n"))[None]))
    spk = m.extract_speaker_embedding(ref_audio) if ref_audio is not None else None
    codec = _codec_prefix(m, language, spk)
    n = codec.shape[1]
    pre = mx.concatenate([mx.broadcast_to(pad, (1, n - 2, pad.shape[-1])), bos], axis=1) \
        + codec[:, :-1]
    parts += [_txt(m, ids[:, :3]), pre]

    if ref_audio is not None and ref_text:
        # ICL voice clone (generate_icl_prompt)
        if ref_codes is None:
            ref_codes = m.speech_tokenizer.encode(ref_audio[None, None, :])  # [1,16,T]
            mx.eval(ref_codes)
        rids = mx.array(tok.encode(
            f"<|im_start|>assistant\n{ref_text}<|im_end|>\n"))[None][:, 3:-2]
        te = mx.concatenate([_txt(m, mx.concatenate([rids, ids[:, 3:-5]], axis=1)), eos], axis=1)
        ce = m.talker.get_input_embeddings()(ref_codes[:, 0, :])
        for i in range(cfg.num_code_groups - 1):
            ce = ce + m.talker.code_predictor.codec_embedding[i](ref_codes[:, i + 1, :])
        ce = mx.concatenate([_cod(m, [cfg.codec_bos_id]), ce], axis=1)
        tl, cl = te.shape[1], ce.shape[1]
        if non_streaming:
            icl = mx.concatenate([
                te + mx.broadcast_to(_cod(m, [cfg.codec_pad_id]), te.shape),
                ce + pad], axis=1)
            trailing = pad
        elif tl > cl:
            icl = te[:, :cl] + ce
            trailing = te[:, cl:]
        else:
            icl = mx.concatenate([te, mx.broadcast_to(pad, (1, cl - tl, pad.shape[-1]))],
                                 axis=1) + ce
            trailing = pad
        parts.append(icl)
    else:
        if non_streaming:
            te = mx.concatenate([_txt(m, ids[:, 3:-5]), eos], axis=1)
            te = te + mx.broadcast_to(_cod(m, [cfg.codec_pad_id]), te.shape)
            parts += [te, pad + _cod(m, [cfg.codec_bos_id])]
            trailing = pad
        else:
            parts.append(_txt(m, ids[:, 3:4]) + codec[:, -1:])
            trailing = mx.concatenate([_txt(m, ids[:, 4:-5]), eos], axis=1)
    return mx.concatenate(parts, axis=1), trailing, pad, ref_codes


def generate_codes(m, input_embeds, trailing, pad, *, temperature=0.9, top_k=50, top_p=1.0,
                   repetition_penalty=1.05, rep_window=100000, sub_temperature=0.9,
                   sub_top_k=50, sub_top_p=1.0, max_tokens=900, min_new_tokens=2):
    """Talker + code-predictor autoregressive loop. Returns (codes [list of [1,16]], hit_eos)."""
    cfg = m.config.talker_config
    cache = m.talker.make_cache()
    code_cache = m.talker.code_predictor.make_cache()
    eos_id = cfg.codec_eos_token_id
    suppress = [i for i in range(cfg.vocab_size - 1024, cfg.vocab_size) if i != eos_id]
    codes, hist = [], []
    x = input_embeds
    t_idx = 0
    hit_eos = False
    for step in range(max_tokens):
        logits, hidden = m.talker(x, cache=cache)
        sup = suppress + ([eos_id] if step < min_new_tokens else [])
        tok = m._sample_token(logits, temperature=temperature, top_k=top_k, top_p=top_p,
                              repetition_penalty=repetition_penalty,
                              repetition_context_size=rep_window,
                              generated_tokens=hist if hist else None, suppress_tokens=sup)
        is_eos = tok[0, 0] == eos_id
        code_tokens = [tok]
        h = hidden[:, -1:, :]
        for c in code_cache:
            c.keys = None
            c.values = None
            c.offset = 0
        for ci in range(cfg.num_code_groups - 1):
            if ci == 0:
                inp = mx.concatenate([h, m.talker.get_input_embeddings()(tok)], axis=1)
            else:
                inp = m.talker.code_predictor.codec_embedding[ci - 1](code_tokens[-1])
            cl, code_cache, _ = m.talker.code_predictor(inp, cache=code_cache, generation_step=ci)
            code_tokens.append(m._sample_token(cl, temperature=sub_temperature, top_k=sub_top_k,
                                               top_p=sub_top_p, repetition_penalty=1.0))
        all_codes = mx.concatenate(code_tokens, axis=1)
        if t_idx < trailing.shape[1]:
            te = trailing[:, t_idx:t_idx + 1, :]
            t_idx += 1
        else:
            te = pad
        ce = m.talker.get_input_embeddings()(tok)
        for i, c in enumerate(code_tokens[1:]):
            ce = ce + m.talker.code_predictor.codec_embedding[i](c)
        x = te + ce
        mx.eval(x, is_eos)
        if is_eos.item():
            hit_eos = True
            break
        hist.append(int(tok[0, 0]))
        codes.append(all_codes)
    return codes, hit_eos


def decode(m, codes, ref_codes=None) -> np.ndarray:
    if not codes:
        return np.zeros(0, dtype=np.float32)
    gen = mx.stack(codes, axis=1)  # [1, T, 16]
    full = gen if ref_codes is None else mx.concatenate(
        [mx.transpose(ref_codes, (0, 2, 1)), gen], axis=1)
    wav = m.speech_tokenizer.decoder.chunked_decode(mx.transpose(full, (0, 2, 1))).squeeze(1)[0]
    total = full.shape[1]
    up = m.speech_tokenizer.decode_upsample_rate
    wav = wav[: total * up]
    if ref_codes is not None:
        cut = int(ref_codes.shape[2] / total * wav.shape[0])
        wav = wav[cut:]
    mx.eval(wav)
    return np.array(wav.astype(mx.float32))


def synth(m, text, *, seed: int, language="chinese", instruct=None, non_streaming=True,
          ref_audio=None, ref_text=None, ref_codes=None, **samp):
    """One seeded take. Returns dict(audio, n_codes, hit_eos, ref_codes)."""
    mx.random.seed(seed)
    ie, tr, pad, rc = build_inputs(m, text, language=language, instruct=instruct,
                                   non_streaming=non_streaming, ref_audio=ref_audio,
                                   ref_text=ref_text, ref_codes=ref_codes)
    codes, hit_eos = generate_codes(m, ie, tr, pad, **samp)
    audio = decode(m, codes, rc)
    mx.clear_cache()
    return {"audio": audio, "n_codes": len(codes), "hit_eos": hit_eos, "ref_codes": rc}
