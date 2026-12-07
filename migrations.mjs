// Each migration runs only when its check query returns no row.
// Shared by local.mjs (node:sqlite) and api/server.mjs (Turso on Vercel).
export const migrations = [
  ['0000_initial.sql', "SELECT name FROM sqlite_master WHERE name='accounts'"],
  ['0001_booking_approval.sql', "SELECT name FROM pragma_table_info('bookings') WHERE name='status'"],
  ['0002_partner_catalog.sql', "SELECT name FROM sqlite_master WHERE name='partner_businesses'"],
  ['0003_caution_fees.sql', "SELECT name FROM sqlite_master WHERE name='caution_fees'"],
  ['0004_customer_finance.sql', "SELECT name FROM sqlite_master WHERE name='stay_transactions'"],
  ['0005_booking_identity.sql', "SELECT name FROM sqlite_master WHERE name='booking_identity'"],
  ['0006_booking_guests.sql', "SELECT name FROM sqlite_master WHERE name='additional_booking_guests'"],
  ['0007_cleaning_schedule.sql', "SELECT name FROM sqlite_master WHERE name='cleaning_assignments'"],
  ['0008_checkout_cleaning.sql', "SELECT name FROM sqlite_master WHERE name='checkout_cleaning'"],
  ['0009_booking_prices.sql', "SELECT name FROM sqlite_master WHERE name='booking_prices'"],
  ['0010_booking_hold.sql', "SELECT name FROM pragma_table_info('bookings') WHERE name='hold_until'"],
  ['0011_password_resets.sql', "SELECT name FROM sqlite_master WHERE name='password_resets'"],
  ['0012_bachs_checkouts.sql', "SELECT name FROM sqlite_master WHERE name='bachs_checkouts'"],
  ['0013_payment_method.sql', "SELECT name FROM pragma_table_info('stay_transactions') WHERE name='method'"],
  ['0014_payment_receipts.sql', "SELECT name FROM pragma_table_info('stay_transactions') WHERE name='receipt_sent'"],
  ['0015_staff_roles.sql', "SELECT name FROM pragma_table_info('accounts') WHERE name='staff_role'"],
  ['0016_guest_whatsapp.sql', "SELECT name FROM pragma_table_info('booking_identity') WHERE name='whatsapp'"],
  ['0017_whatsapp_receipt_sent.sql', "SELECT name FROM pragma_table_info('stay_transactions') WHERE name='whatsapp_sent'"],
  ['0018_stay_extensions.sql', "SELECT name FROM sqlite_master WHERE name='stay_extensions'"],
  ['0019_imported_booking_holds.sql', "SELECT name FROM sqlite_master WHERE name='calendar_reservations'"],
];
