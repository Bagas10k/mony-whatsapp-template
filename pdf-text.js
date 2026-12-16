const { PDFParse } = require('pdf-parse');

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const parser = new PDFParse({ data: new Uint8Array(Buffer.concat(chunks)), isEvalSupported: false, stopAtErrors: true });
  try {
    const result = await parser.getText({ partial: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] });
    process.stdout.write(result.text.slice(0, 30000));
  } finally { await parser.destroy(); }
}

main().catch(() => { process.exitCode = 1; });
