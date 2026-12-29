-- The list shows the newest payments, and must stay quick after years of them.
CREATE INDEX evidence_newest ON evidence (occurred_at DESC) WHERE kind = 'payment';
