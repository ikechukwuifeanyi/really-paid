-- The owner can choose between AI companies. Every setting so far was for the only one there was.

ALTER TABLE ai_setting ADD COLUMN company text NOT NULL DEFAULT 'anthropic'
    CHECK (company ~ '^[a-z]{1,20}$');
COMMENT ON COLUMN ai_setting.company IS 'Whose key it is. A key is never sent to another company.';
