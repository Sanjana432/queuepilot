# Engineering walkthrough

## Reproduce the comparison

Use the [README setup](README.md) to start the bundled demo and run the checks.

Replay the same arrival trace against two staffing plans. Inspect wait-time quantiles, service target, and labor cost together.

## Verify the result

When staffing shifts from quiet to busy hours, show which ticket intervals change. Compare tail wait and cost at matched workload rather than relying on mean alone.

## Explain the tradeoff

The experiment assumes the trace and service model capture demand. In practice, abandonment and staff skill mix can change outcomes even at the same headcount.
