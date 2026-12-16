const { createHash } = require('node:crypto');

function guardOutgoing(client) {
  const send = client.sendMessage.bind(client);
  const pending = new Map();
  const recent = new Map();
  const ids = new Set();
  const key = text => createHash('sha256').update(text).digest('hex');

  client.sendMessage = async (target, content, options) => {
    const text = typeof content === 'string' ? content : options?.caption;
    if (!text) return send(target, content, options);
    const hash = key(text);
    pending.set(hash, (pending.get(hash) || 0) + 1);
    try {
      const result = await send(target, content, options);
      if (result?.id?._serialized) {
        ids.add(result.id._serialized);
        if (ids.size > 1000) ids.delete(ids.values().next().value);
      }
      return result;
    }
    finally {
      if (pending.get(hash) === 1) pending.delete(hash);
      else pending.set(hash, pending.get(hash) - 1);
      recent.set(hash, Date.now());
      if (recent.size > 500) recent.delete(recent.keys().next().value);
    }
  };

  return msg => {
    if (ids.has(msg.id?._serialized)) return true;
    if (typeof msg.body !== 'string' || !msg.body) return false;
    const hash = key(msg.body);
    return pending.has(hash) || Date.now() - recent.get(hash) < 60000;
  };
}

module.exports = { guardOutgoing };
