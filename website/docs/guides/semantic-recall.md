---
id: semantic-recall
title: Semantic recall
---

# Semantic recall

By default Loopmind matches tasks by their words, plus a lightweight hashing embedder. That finds a repeat of the same task, but not a reworded one.

```bash
loopmind semantic on     # use a local embedding model
loopmind semantic off
loopmind semantic        # show the current setting
```

## What turning it on does

- Downloads a small embedding model (about 25 MB) the first time, via the optional `@huggingface/transformers` package, and runs it **locally**. Nothing is sent anywhere after the download.
- Lets "make the update keep the priority field" match "fix update dropping priority".

## Measured effect

On a small labeled set:

| | same wording | reworded | unrelated stays silent |
| --- | --- | --- | --- |
| words only | 8 / 8 | 0 / 7 | 10 / 10 |
| with semantic model | 8 / 8 | 4 / 7 | 10 / 10 |

A query took about 3 ms. The reworded set is small and 3 of 7 still missed, so treat this as an improvement, not a guarantee.

## Cost

Each hook is its own short-lived process, so the model is loaded per use. The first load took about 22 seconds on the test machine; later loads are faster because the files are cached. That is why it is opt-in. If the model cannot load, Loopmind falls back to the default matcher.
