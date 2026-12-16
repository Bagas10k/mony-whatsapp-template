function proactiveDelivery({ send, active, now = Date.now }) {
  let failures = 0;
  let pausedUntil = 0;
  let pending = false;

  const available = () => active() && !pending && now() >= pausedUntil;

  async function notify(target, text) {
    if (!available()) throw new Error('Pengiriman proaktif sedang dijeda.');
    pending = true;
    try {
      await send(target, text);
      failures = 0;
    } catch (error) {
      failures++;
      if (failures >= 3) pausedUntil = now() + 15 * 60000;
      throw error;
    } finally { pending = false; }
  }

  return { available, notify };
}

module.exports = { proactiveDelivery };
