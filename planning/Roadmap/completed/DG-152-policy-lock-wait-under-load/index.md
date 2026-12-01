# Policy lock waits no longer fail requests under load

## Concepts

* [Policy lock waits no longer fail requests under load](item.md) - Under concurrent use, no hosted request answers 503 because its transaction waited for the policy row lock, and the full hosted browser walk's 5xx sweep passes with no policy-lock failures.
