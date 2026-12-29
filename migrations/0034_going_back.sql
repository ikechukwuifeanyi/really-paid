-- A provider can say that a payment is going back before it says how much. That is kept with what was read,
-- as "back" in one of the problems, and it holds the number of the payment.
CREATE INDEX notice_read_back ON notice_read (notice_id) WHERE problems @? '$[*].back';
