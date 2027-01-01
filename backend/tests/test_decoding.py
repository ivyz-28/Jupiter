"""The decoding loop, checked against a scripted stand-in for the model.

The stand-in has "memorised" target sequences and answers exactly as a real
checkpoint would in each training regime -- including answering garbage when
it is fed a decoder input it was never trained on. That makes these tests
sensitive to precisely the bug this module exists for: feeding the decoder
the wrong tokens.
"""
import math
from types import SimpleNamespace

import pytest
import torch

from app.services import decoding
from app.services.decoding import SKIP_ONE, STANDARD, decode, decoder_prefix

BOS, PAD, EOS, GARBAGE = 0, 1, 2, 99
VOCAB = 100


class _Cache:
    """Mimics a transformers decoder cache: remembers what each row was fed."""
    def __init__(self, rows):
        self.rows = rows

    def reorder_cache(self, beam_idx):
        self.rows = [list(self.rows[i]) for i in beam_idx.tolist()]


class ScriptedModel:
    """`table` maps a decoder input (as a tuple) -> {next token: probability}.
    Any decoder input that is not in the table yields GARBAGE, the way a real
    model does when it is fed something it was never trained on."""
    def __init__(self, table):
        self.table = table

    def get_encoder(self):
        return lambda pixel_values: SimpleNamespace(last_hidden_state=torch.zeros(1, 3, 8))

    def _next(self, decoder_input):
        dist = self.table.get(tuple(decoder_input), {GARBAGE: 1.0})
        logits = torch.full((VOCAB,), -30.0)
        for token, prob in dist.items():
            logits[token] = math.log(prob)
        return logits

    def __call__(self, encoder_outputs, decoder_input_ids, past_key_values=None, use_cache=True):
        assert encoder_outputs.last_hidden_state.shape[0] == decoder_input_ids.shape[0]
        rows = decoder_input_ids.tolist()
        if past_key_values is not None:
            rows = [old + new for old, new in zip(past_key_values.rows, rows)]
        logits = torch.stack([self._next(row) for row in rows]).unsqueeze(1)
        return SimpleNamespace(logits=logits, past_key_values=_Cache(rows) if use_cache else None)


def trained_input(mode, tokens_so_far):
    """The decoder input each training regime pairs with "predict the next token".
    Written out by hand here, independently of the code under test."""
    if mode == STANDARD:
        return (BOS, *tokens_so_far)                      # sees everything so far
    if not tokens_so_far:
        return (BOS,)
    return (BOS, BOS, *tokens_so_far[:-1])                # double shift: never sees the latest token


def scripted(mode, table):
    """table: tokens so far -> distribution of the next token."""
    return ScriptedModel({trained_input(mode, list(context)): dist for context, dist in table.items()})


def memorised(mode, target):
    """A model that knows exactly one sequence."""
    sequence = list(target) + [EOS]
    return scripted(mode, {tuple(sequence[:k]): {token: 1.0} for k, token in enumerate(sequence)})


def run(model, mode, **kwargs):
    return decode(model, torch.zeros(1, 3, 4, 4), mode=mode, start_token_id=BOS, eos_token_id=EOS,
                  pad_token_id=PAD, **kwargs)


TARGET = [11, 12, 13, 12, 12, 14, 15]


@pytest.mark.parametrize("mode", [STANDARD, SKIP_ONE])
@pytest.mark.parametrize("num_beams", [1, 4])
@pytest.mark.parametrize("use_cache", [True, False])
def test_recovers_the_full_sequence_in_the_matching_mode(mode, num_beams, use_cache):
    result = run(memorised(mode, TARGET), mode, num_beams=num_beams, use_cache=use_cache)
    assert result.token_ids == TARGET
    assert result.finished
    assert result.confidence == pytest.approx(1.0, abs=1e-3)


def test_early_poor_endings_do_not_stop_a_better_longer_answer():
    """Two weak "stop here" hypotheses finish first; the search must go on."""
    model = scripted(STANDARD, {
        (): {11: 0.6, 12: 0.4},
        (11,): {13: 0.7, EOS: 0.3},
        (12,): {EOS: 0.9, 13: 0.1},
        (11, 13): {14: 0.7, EOS: 0.3},
        (11, 13, 14): {15: 1.0},
        (11, 13, 14, 15): {EOS: 1.0},
    })
    assert run(model, STANDARD, num_beams=2).token_ids == [11, 13, 14, 15]


@pytest.mark.parametrize("model_mode, decode_mode", [(SKIP_ONE, STANDARD), (STANDARD, SKIP_ONE)])
def test_the_wrong_mode_does_not_recover_it(model_mode, decode_mode):
    result = run(memorised(model_mode, TARGET), decode_mode, max_new_tokens=12)
    assert result.token_ids != TARGET


def test_standard_decoding_of_a_double_shifted_model_drops_every_other_token():
    """The original symptom: `1+1=2` -> `1 1 2`."""
    one, plus, equals, two = 21, 22, 23, 24
    # What a double-shifted model does when fed its own latest output: it takes
    # that token for the one *before* the latest and skips ahead.
    model = ScriptedModel({
        (BOS,): {one: 1.0},                       # correct first token
        (BOS, one): {one: 1.0},                   # thinks only "1" is written, skips "+"
        (BOS, one, one): {two: 1.0},              # thinks "1+1" is written, skips "="
        (BOS, one, one, two): {EOS: 1.0},
    })
    assert run(model, STANDARD).token_ids == [one, one, two]
    assert run(memorised(SKIP_ONE, [one, plus, one, equals, two]), SKIP_ONE).token_ids == [one, plus, one, equals, two]


def test_decoder_prefix_shapes():
    assert decoder_prefix([], STANDARD, 0) == [0]
    assert decoder_prefix([5, 6], STANDARD, 2) == [2, 5, 6]
    assert decoder_prefix([], SKIP_ONE, 0) == [0]
    assert decoder_prefix([5], SKIP_ONE, 0) == [0, 0]
    assert decoder_prefix([5, 6, 7], SKIP_ONE, 0) == [0, 0, 5, 6]


def test_stops_at_max_new_tokens_and_reports_unfinished():
    forever = scripted(STANDARD, {tuple([7] * n): {7: 1.0} for n in range(50)})
    result = run(forever, STANDARD, max_new_tokens=5)
    assert result.token_ids == [7] * 5 and not result.finished


def test_pad_also_ends_the_sequence():
    model = scripted(STANDARD, {(): {8: 1.0}, (8,): {PAD: 1.0}})
    assert run(model, STANDARD).token_ids == [8]


def test_beam_search_finds_a_better_sequence_than_greedy():
    table = {
        (): {40: 0.6, 50: 0.4},
        (40,): {41: 0.2, 42: 0.2, 43: 0.2, 44: 0.2, 45: 0.2},
        **{(40, t): {EOS: 1.0} for t in (41, 42, 43, 44, 45)},
        (50,): {51: 1.0},
        (50, 51): {EOS: 1.0},
    }
    greedy = run(scripted(STANDARD, table), STANDARD, num_beams=1)
    beam = run(scripted(STANDARD, table), STANDARD, num_beams=3)
    assert greedy.token_ids[0] == 40
    assert beam.token_ids == [50, 51]
    assert beam.confidence > greedy.confidence


def test_confidence_reflects_uncertainty():
    model = scripted(STANDARD, {(): {8: 0.5, 9: 0.5}, (8,): {EOS: 1.0}, (9,): {EOS: 1.0}})
    result = run(model, STANDARD)
    assert result.confidence == pytest.approx(math.sqrt(0.5), abs=1e-3)      # geometric mean of 0.5 and 1.0


def test_rejects_bad_arguments():
    model = memorised(STANDARD, TARGET)
    with pytest.raises(ValueError):
        run(model, "nonsense")
    with pytest.raises(ValueError):
        decode(model, torch.zeros(2, 3, 4, 4), mode=STANDARD)


# ---- skip-one repair rules -------------------------------------------------
STRINGS = ["<s>", "<pad>", "</s>", "x", "Ġx", "^", "Ġ=", "{", "2", "Ġ\\"]
ALL_STRINGS = STRINGS + [f"tok{i}" for i in range(len(STRINGS), VOCAB)]      # one string per vocabulary entry


def _logprobs(probabilities):
    out = torch.full((len(STRINGS),), 1e-9)
    for token, prob in probabilities.items():
        out[token] = prob
    return out.log()


def test_rules_pool_spacing_variants_of_one_symbol():
    # "x" (0.3) + " x" (0.25) together beat "^" (0.4)
    adjusted = decoding._skip_one_rules(_logprobs({3: 0.3, 4: 0.25, 5: 0.4}), None, STRINGS)
    assert int(adjusted.argmax()) == 3
    assert float(adjusted[3].exp()) == pytest.approx(0.55 / 0.95, abs=1e-3)
    assert adjusted[4] == float("-inf")


def test_rules_forbid_repeating_the_previous_symbol_but_not_brackets():
    adjusted = decoding._skip_one_rules(_logprobs({5: 0.7, 8: 0.3}), 5, STRINGS)        # after "^"
    assert int(adjusted.argmax()) == 8
    adjusted = decoding._skip_one_rules(_logprobs({4: 0.7, 8: 0.3}), 3, STRINGS)        # " x" after "x"
    assert int(adjusted.argmax()) == 8
    adjusted = decoding._skip_one_rules(_logprobs({7: 0.7, 8: 0.3}), 7, STRINGS)        # "{" after "{"
    assert int(adjusted.argmax()) == 7


def test_rules_are_applied_only_in_skip_one_mode():
    # After "x" the model prefers " x" (0.6) over "2" (0.4).
    table = {(): {3: 1.0}, (3,): {4: 0.6, 8: 0.4}, (3, 4): {EOS: 1.0}, (3, 8): {EOS: 1.0}}
    standard = run(scripted(STANDARD, table), STANDARD, token_strings=ALL_STRINGS)
    assert standard.token_ids == [3, 4]                 # "x x" stands: no rules in standard mode
    skip_table = {(): {3: 1.0}, (3,): {4: 0.6, 8: 0.4}, (3, 8): {EOS: 1.0}, (3, 4): {EOS: 1.0}}
    with_rules = run(scripted(SKIP_ONE, skip_table), SKIP_ONE, token_strings=ALL_STRINGS)
    without = run(scripted(SKIP_ONE, skip_table), SKIP_ONE)
    assert without.token_ids[:2] == [3, 4]
    assert with_rules.token_ids[:2] == [3, 8]           # the repeat is ruled out


# ---- which mode does a checkpoint need? -------------------------------------
def test_mode_marker_round_trip(tmp_path):
    assert decoding.read_mode(tmp_path) == SKIP_ONE         # no marker: an old-script checkpoint
    decoding.write_mode(tmp_path, STANDARD)
    assert decoding.read_mode(tmp_path) == STANDARD
    (tmp_path / decoding.MARKER_FILE).write_text("whatever")
    with pytest.raises(ValueError):
        decoding.read_mode(tmp_path)
