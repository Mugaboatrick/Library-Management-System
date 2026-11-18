const resolveCustomerIdByExactQr = async (db, rawQr) => {
  const raw = String(rawQr || '').trim();
  if (!raw || raw.length > 2048) return null;

  const values = [...new Set([raw, raw.toUpperCase(), raw.toLowerCase()])];
  if (/^(?:(?:STU|TCH|GST|LIB)[-_ ]?\d{1,8}|\d{4,})$/i.test(raw)) {
    values.push(raw.replace(/[^A-Za-z0-9]/g, ''));
  }
  const candidates = [...new Set(values.filter(Boolean))];
  const [rows] = await db.query(
    `SELECT DISTINCT u.customer_id
       FROM users u
      WHERE u.customer_id IN (?)
         OR u.physical_card_no IN (?)
         OR EXISTS (
              SELECT 1
                FROM customer_cards cc
               WHERE cc.user_id = u.id
                 AND (cc.card_number IN (?) OR cc.qr_code_data IN (?))
            )
      LIMIT 2`,
    [candidates, candidates, candidates, candidates]
  );
  return rows.length === 1 ? rows[0].customer_id : null;
};

module.exports = { resolveCustomerIdByExactQr };
