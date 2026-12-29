# Restore from a backup

**Goal:** working again within an hour.

On the template, `deploy/restore backups/<name>.dump` does steps 1 to 4, and keeps what was there in a second database. By hand:

1. Stop the app, so nothing writes to two places.
2. Create an empty PostgreSQL 18 database. Restore the newest good backup as the owner login.
3. Run the migration step with both settings. It creates the limited login again.
4. Start the app. Open `/readyz`.
5. Compare the number of payments and the newest one with what the owner remembers or exported.
6. Close the gap: ask each connection to catch up, then upload the statement for the missing days. Repeats are recognised.
7. If the master key is lost, enter each connection again.
8. If a customer was removed after that backup was made, [remove them again](../privacy.md#when-a-customer-asks). Their name is back. It is also in the database that was set aside, until you delete that.
9. Write down how long it took.

`scripts/smoke` restores a small made-up backup on the same server every time. Rehearse a full restore on another computer before you need one.
