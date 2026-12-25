# Two-stage innate review plus adaptive cross-family witness

Runs multi-pass same-model `bash` self-review first (sweeping broad multi-file bugs with no 3-probe ceiling), then runs cross-family `--witness` on the cleaned diff (`--review-model <self> --witness <other>`, keeping `replacesReview: false`).
