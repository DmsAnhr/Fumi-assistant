// Satu pekerjaan per chat. Tetap jalan walau layar HP terkunci atau browser ditutup.
const jobs = new Map();

export const getJob = (chatId) => jobs.get(chatId);

export function createJob(chatId) {
  const job = {
    controller: new AbortController(),
    listeners: new Set(),
    text: '',
    status: 'Mengirim…',
    deleted: false,
    emit(event) {
      if (event.type === 'delta') {
        job.text += event.text;
        job.status = null;
      }
      if (event.type === 'status') job.status = event.text;
      for (const res of job.listeners) write(res, event);
    },
    finish(event) {
      for (const res of job.listeners) {
        write(res, event);
        res.end();
      }
      job.listeners.clear();
      jobs.delete(chatId);
    },
  };
  jobs.set(chatId, job);
  return job;
}

const write = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`);

export function subscribe(job, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  write(res, { type: 'snapshot', text: job.text, status: job.status });
  job.listeners.add(res);
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);
  res.on('close', () => {
    clearInterval(heartbeat);
    job.listeners.delete(res);
  });
}
