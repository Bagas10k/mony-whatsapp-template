const { ask } = require('./model');
ask([{ role: 'user', content: 'Balas tepat dengan: MONY_WA_OK' }]).then(answer => {
  if (answer !== 'MONY_WA_OK') throw new Error('Unexpected model reply');
  console.log(answer);
}).catch(error => { console.error(error.message); process.exitCode = 1; });
