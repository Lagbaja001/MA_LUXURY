ALTER TABLE caution_fees ADD COLUMN payment TEXT REFERENCES stay_transactions(id);
