-- When the owner sent this payment's receipt on WhatsApp (the one-tap message from the finance page).
ALTER TABLE stay_transactions ADD COLUMN whatsapp_sent TEXT;
