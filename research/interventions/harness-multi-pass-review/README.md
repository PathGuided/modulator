# Multi-pass executable self-review in disposable copies

Runs `fresh-self-review` with an explicit audit contract (`REVIEW_AUDIT_GUIDE`), up to three review passes so repairs are re-checked instead of accepted blindly, and a `bash` tool inside the disposable copy so the reviewer can run live probes and tests.
