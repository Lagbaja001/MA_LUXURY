-- Where the guest's payment receipt goes on WhatsApp (whatsapp.mjs), as digits with the country code.
ALTER TABLE booking_identity ADD COLUMN whatsapp TEXT;
