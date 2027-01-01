"""
Decoding for TrOCR math checkpoints: ordinary checkpoints and ones trained
with the transformers 4.5x "double label shift" bug.

THE BUG
-------
In transformers 4.5x (confirmed in 4.57.6), `VisionEncoderDecoderModel.forward`
builds `decoder_input_ids = shift_tokens_right(labels)` and then computes the
loss with `self.loss_function`, which falls back to `ForCausalLMLoss` -- a
loss that shifts the labels by one position *again*. The tell-tale line in the
training log is:

    `loss_type=None` was set in the config but it is unrecognized.
    Using the default loss: `ForCausalLMLoss`.

With labels  L = [<s>, t1, t2, ..., </s>]  the decoder was therefore trained as

    position p sees   [<s>, L[0], ..., L[p-1]]     (normal, shifted right)
    position p target L[p+1]                        (should have been L[p])

i.e. "given everything up to t(p-1), predict t(p+1)" -- one token is skipped.
Ordinary decoding (`model.generate`) feeds each produced token straight back
in, the model treats it as the token *before* the one to skip, and you get
every other token: `3.2` -> `32`, `\\sqrt` -> `\\rt`, `1+1=2` -> `1 1 2`.

MODE "skip-one"  (checkpoints trained with the bug)
---------------------------------------------------
The checkpoint learned a consistent task, just offset by one, so feed the
decoder its own output delayed by one extra step:

    decoder input : <s>  <s>  t1  t2  t3 ...
    decoder output: t1   t2   t3  t4  t5 ...

Every token is then predicted under exactly the conditions seen in training.
The catch: token k is predicted WITHOUT seeing token k-1. Where two readings
are both plausible, neighbouring tokens can come from different readings, and
an unsure model tends to repeat itself. Two repair rules (`_skip_one_rules`)
and beam search recover a lot of that, but it is a workaround: long or deeply
nested expressions still go wrong. Retraining with the corrected loss is the
cure.

MODE "standard"  (checkpoints trained with the fixed scripts, or stock ones)
----------------------------------------------------------------------------
Ordinary next-token decoding: decoder input = [start] + tokens so far.

Which mode a checkpoint needs is recorded in `decoding.txt` inside the
checkpoint folder (written by the fixed training scripts). A folder without
that file is assumed to come from the old scripts and gets "skip-one".
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import torch

STANDARD = "standard"
SKIP_ONE = "skip-one"
MODES = (STANDARD, SKIP_ONE)
MARKER_FILE = "decoding.txt"


@dataclass
class DecodeResult:
    token_ids: list[int]        # generated tokens (stop token excluded)
    mean_logprob: float         # average log-probability per generated token
    finished: bool              # True if the model ended the sequence itself

    @property
    def confidence(self) -> float:
        """Geometric-mean token probability, in [0, 1]."""
        if not self.token_ids or not math.isfinite(self.mean_logprob):
            return 0.0
        return math.exp(self.mean_logprob)


def read_mode(checkpoint_dir) -> str:
    """Decoding mode for a checkpoint folder (see module docstring)."""
    marker = Path(checkpoint_dir) / MARKER_FILE
    if not marker.exists():
        return SKIP_ONE
    mode = marker.read_text().strip()
    if mode not in MODES:
        raise ValueError(f"{marker} must contain one of {MODES}, found {mode!r}")
    return mode


def write_mode(checkpoint_dir, mode: str) -> None:
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}")
    (Path(checkpoint_dir) / MARKER_FILE).write_text(mode + "\n")


def decoder_prefix(tokens: list[int], mode: str, start_token_id: int) -> list[int]:
    """Decoder input needed to predict the token that follows `tokens`."""
    if mode == STANDARD:
        return [start_token_id] + tokens
    # skip-one: [<s>, <s>, t1, t2, ...] cut so the last input is t(k-2)
    return ([start_token_id, start_token_id] + tokens)[: len(tokens) + 1]


# --------------------------------------------------------------------------
# Repair rules for skip-one decoding
# --------------------------------------------------------------------------
_MAY_REPEAT = set("{}()[]|")


def _symbol(token_string: str) -> str:
    """Token text without the BPE leading-space marker."""
    return token_string.lstrip("Ġ ")


def _skip_one_rules(logprobs: torch.Tensor, previous: int | None, token_strings, top_k: int = 30):
    """Two repairs for double-shifted checkpoints, applied to one step's log-probs.

    1. `x` and ` x` are the same symbol with different spacing but different
       tokens, so they split the vote and a less likely symbol can win. Pool
       the probability of spacing variants onto the most likely variant.
    2. An unsure model predicts the previous position again ("x x", "^ ^",
       "= =") and then keeps doing it. Forbid an immediate repeat of the same
       symbol, except brackets, which legitimately repeat.
    """
    values, indices = logprobs.topk(min(top_k, logprobs.numel()))
    previous_symbol = _symbol(token_strings[previous]) if previous is not None else None
    groups: dict[str, list] = {}
    for prob, token in zip(values.exp().tolist(), indices.tolist()):
        symbol = _symbol(token_strings[token])
        if symbol and symbol == previous_symbol and not set(symbol) <= _MAY_REPEAT:
            continue
        if symbol in groups:
            groups[symbol][0] += prob
        else:
            groups[symbol] = [prob, token]
    if not groups:
        return logprobs
    total = sum(group[0] for group in groups.values())
    adjusted = torch.full_like(logprobs, float("-inf"))
    for mass, token in groups.values():
        adjusted[token] = math.log(mass / total)
    return adjusted


def _reorder(past, beam_idx: torch.Tensor):
    """Re-index a decoder cache along the batch dimension (beam search)."""
    if hasattr(past, "reorder_cache"):          # transformers Cache objects
        past.reorder_cache(beam_idx)
        return past
    return tuple(tuple(t.index_select(0, beam_idx) for t in layer) for layer in past)


# --------------------------------------------------------------------------
# Decoding
# --------------------------------------------------------------------------
@torch.no_grad()
def decode(
    model,
    pixel_values: torch.Tensor,
    *,
    mode: str,
    start_token_id: int = 0,
    eos_token_id: int = 2,
    pad_token_id: int = 1,
    num_beams: int = 1,
    max_new_tokens: int = 160,
    length_penalty: float = 1.0,
    use_cache: bool = True,
    token_strings=None,
) -> DecodeResult:
    """Decode ONE image (pixel_values of shape [1, 3, H, W]).

    mode            "standard" or "skip-one" (see module docstring / read_mode)
    start_token_id  first decoder input. <s> (0) for checkpoints from these
                    training scripts; stock TrOCR checkpoints use </s> (2).
    num_beams       1 = greedy
    token_strings   tokenizer.convert_ids_to_tokens(range(vocab_size)). Needed
                    for the skip-one repair rules; ignored in standard mode.
    """
    if mode not in MODES:
        raise ValueError(f"mode must be one of {MODES}, got {mode!r}")
    if pixel_values.shape[0] != 1:
        raise ValueError("decode() handles one image at a time")
    num_beams = max(1, int(num_beams))
    device = pixel_values.device
    stop_tokens = (eos_token_id, pad_token_id)
    apply_rules = mode == SKIP_ONE and token_strings is not None

    encoder_outputs = model.get_encoder()(pixel_values=pixel_values)
    encoder_states = encoder_outputs.last_hidden_state

    live: list[tuple[list[int], float]] = [([], 0.0)]        # (tokens, summed log-prob)
    done: list[tuple[list[int], float]] = []                  # (tokens, normalised score)
    past = None
    fed = 0                                                   # decoder inputs already in the cache

    def normalised(score: float, length: int) -> float:
        return score / (max(length, 1) ** length_penalty)

    for _ in range(max_new_tokens):
        prefixes = [decoder_prefix(tokens, mode, start_token_id) for tokens, _ in live]
        decoder_input = torch.tensor(prefixes, device=device)
        if use_cache and past is not None:
            decoder_input = decoder_input[:, fed:]
        encoder_outputs.last_hidden_state = encoder_states.expand(len(live), -1, -1)
        out = model(
            encoder_outputs=encoder_outputs,
            decoder_input_ids=decoder_input,
            past_key_values=past if use_cache else None,
            use_cache=use_cache,
        )
        fed = len(prefixes[0])
        logprobs = torch.log_softmax(out.logits[:, -1].float(), dim=-1).cpu()     # [live, vocab]
        if apply_rules:
            logprobs = torch.stack([
                _skip_one_rules(logprobs[b], tokens[-1] if tokens else None, token_strings)
                for b, (tokens, _) in enumerate(live)
            ])

        top_lp, top_tok = logprobs.topk(min(num_beams, logprobs.shape[-1]), dim=-1)
        candidates = [
            (score + float(top_lp[b, j]), b, int(top_tok[b, j]))
            for b, (_, score) in enumerate(live)
            for j in range(top_lp.shape[1])
            if math.isfinite(float(top_lp[b, j]))
        ]
        candidates.sort(key=lambda c: c[0], reverse=True)

        new_live, parents = [], []
        for score, b, token in candidates[:num_beams]:
            tokens = live[b][0]
            if token in stop_tokens:
                # The ending is scored too, so "stop here" competes fairly with longer hypotheses.
                done.append((tokens, normalised(score, len(tokens) + 1)))
            else:
                new_live.append((tokens + [token], score))
                parents.append(b)
        live = new_live
        if not live:
            break
        if use_cache:
            past = _reorder(out.past_key_values, torch.tensor(parents, device=device))
        if done:
            # Log-probabilities only decrease, so once the best finished hypothesis
            # beats the best a live one can still reach, the search is over.
            best_done = max(score for _, score in done)
            best_live = max(normalised(score, len(tokens) + 1) for tokens, score in live)
            if best_done >= best_live:
                break

    if done:
        tokens, score = max(done, key=lambda d: d[1])
        # undo the length normalisation, then average over tokens + the stop token
        mean_logprob = score * ((len(tokens) + 1) ** length_penalty) / (len(tokens) + 1)
        return DecodeResult(token_ids=tokens, mean_logprob=mean_logprob, finished=True)
    tokens, total = max(live, key=lambda h: normalised(h[1], len(h[0])))
    return DecodeResult(token_ids=tokens, mean_logprob=total / max(len(tokens), 1), finished=False)
