# Zero-token deterministic runtime traps (strict replay, red-on-old, escrow rollback)

Three zero-LLM post-build deterministic checks evaluated offline before investing in paid verification:
1. Re-running Node tests under strict rejection flags (`--unhandled-rejections=throw`).
2. Checking whether repair tests fail on the pre-repair patch ("red-on-old") to reject fake repairs.
3. Escrow rollback when a witness repair fails to improve or breaks existing tests.
