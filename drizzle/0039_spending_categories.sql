-- Caution deposits given back are not spending, and the RRI column is called ROI.
DELETE FROM expenses WHERE category='Caution fee refunds';
UPDATE expenses SET category='ROI' WHERE category='RRI';
INSERT INTO business_settings (name,value) VALUES ('spending_categories_2',date('now')) ON CONFLICT(name) DO NOTHING;
