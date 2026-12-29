# Go back after a bad update

**Goal:** the last good version running within 15 minutes.

1. Note the time and what is wrong. Don't investigate yet.
2. Run `deploy/go-back`. It starts the version before the last update, and leaves the database alone. Without the template: start the previous image again.
3. Open `/readyz`, then one known payment.
4. Messages that arrived meanwhile were saved first. Check that they are processed.
5. If the previous version can't start, [restore](restore.md) the backup that `deploy/update` made. Anything after it must be fetched again or uploaded.
6. Write down what happened, and [report it](https://github.com/ikechukwuifeanyi/really-paid/issues) without personal details.

Rehearsed with every run of `scripts/smoke`: a good update undone, one whose database change fails, and one that never becomes ready.
