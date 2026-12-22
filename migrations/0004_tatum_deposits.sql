-- deposits are matched on-chain: one receiving address per coin, and each pending deposit gets its own exact amount
ALTER TABLE deposits ADD COLUMN pay_address TEXT;
ALTER TABLE deposits ADD COLUMN pay_amount TEXT;
ALTER TABLE deposits ADD COLUMN tx_id TEXT;
-- a transaction can only ever pay one deposit, and two waiting deposits never share an amount
CREATE UNIQUE INDEX deposits_tx ON deposits(tx_id) WHERE tx_id IS NOT NULL;
CREATE UNIQUE INDEX deposits_pending_amount ON deposits(crypto, pay_amount) WHERE status = 'pending' AND pay_amount IS NOT NULL;
