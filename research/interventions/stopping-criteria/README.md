# Recognize when verification is complete

[Earlier Go and Rust trials](trials/check-freshness/history.md) found that agents sometimes repeated checks on unchanged inputs.

The proposed mechanism is an explicit stopping criterion. When a verification reminder fires, explain when an existing full pass is sufficient. Keep the finish gate and accepted commands fixed.

The prediction is fewer redundant jobs. The corresponding risk is a premature finish after a later edit or a pass in another project. Score those outcomes separately.
