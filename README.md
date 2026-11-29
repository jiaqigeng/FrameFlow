# FrameFlow

FrameFlow’s goal is to find a moment described in plain words and return the matching clip with its timestamp in the source video.

## Repository layout

- `src/frameflow/` contains the Python package scaffold. `ingest.py`, `understand.py`, `embeddings.py`, and `store.py` cover the indexing pipeline. `search.py` and `clip.py` cover retrieval and playback excerpts. `cli.py` is reserved for the command-line interface.
- `tests/test_search.py` is reserved for search tests. `tests/fixtures/queries.json` will hold queries and expected time ranges as test cases are added.
- `AGENTS.md` records the project goals.
