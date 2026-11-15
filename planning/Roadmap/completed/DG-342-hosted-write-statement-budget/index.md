# Hosted writes send fewer database statements

## Concepts

* [Hosted writes send fewer database statements](item.md) - Every hosted write route (document save, create, rename, move, delete, comment, lock take and release, folder and project edits, publish) has a measured statement count and a target in a write budget harness like the read harness, and the routes the owner uses most meet their targets without changing the policy evaluator, the policy epoch or what a write checks.
