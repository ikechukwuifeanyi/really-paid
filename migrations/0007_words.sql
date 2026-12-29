-- What a source wrote about the money, such as a statement's description. People recognise it; no
-- rule reads it.
ALTER TABLE evidence ADD COLUMN words text CHECK (length(words) BETWEEN 1 AND 300);
