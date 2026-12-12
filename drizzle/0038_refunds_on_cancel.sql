-- A booking cancelled before the stay is refunded: record the refund for bookings already cancelled with money paid.
INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method)
  SELECT lower(hex(randomblob(16))),b.id,'refund',s.net,date('now'),'CANCELLED-'||b.id,b.account,strftime('%Y-%m-%dT%H:%M:%fZ','now'),''
  FROM bookings b JOIN (SELECT booking,SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END) AS net FROM stay_transactions GROUP BY booking) s ON s.booking=b.id
  WHERE b.status='cancelled' AND b.no_show_at IS NULL AND s.net>0
  ON CONFLICT(kind,reference) DO NOTHING;
INSERT INTO business_settings (name,value) VALUES ('refunds_on_cancel',date('now')) ON CONFLICT(name) DO NOTHING;
