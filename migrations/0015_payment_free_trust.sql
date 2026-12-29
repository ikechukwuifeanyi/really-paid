-- "Needs attention" asks this of every payment at once, so it is answered in one pass.
CREATE OR REPLACE VIEW payment_free AS
SELECT n.id, n.currency, greatest(n.amount_minor - n.reversed_minor, 0) AS left_minor,
       greatest(n.amount_minor - n.reversed_minor - m.matched, 0)::bigint AS free_minor,
       n.trust, n.occurred_at
FROM payment_now n
CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor), 0) AS matched FROM order_match
    WHERE payment_id = n.id AND undone_at IS NULL) m;
