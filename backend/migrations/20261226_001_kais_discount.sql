-- KAIS tutan üyenin %10 indirimli tutarları (107.91, 35.91) ödeme tablosunda kabul edilir.
-- Elle uygulanır: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/migrations/20261226_001_kais_discount.sql
-- Tek işlem; birden fazla kez çalıştırmak güvenlidir.
BEGIN;
ALTER TABLE nowpayments_payments DROP CONSTRAINT IF EXISTS nowpayments_payments_price_amount_check;
ALTER TABLE nowpayments_payments ADD CONSTRAINT nowpayments_payments_price_amount_check
    CHECK (price_amount IN (119.90, 39.90, 107.91, 35.91));
COMMIT;
