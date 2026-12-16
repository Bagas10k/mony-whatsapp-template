function activityLog() {
  const entries = [];
  let sequence = 0;

  function record(event, detail) {
    entries.push({ id: ++sequence, at: new Date().toISOString(), event, detail });
    if (entries.length > 100) entries.shift();
    console.log(`[mony] ${event}: ${detail}`);
  }

  return { record, list: () => entries.slice() };
}

module.exports = { activityLog };
