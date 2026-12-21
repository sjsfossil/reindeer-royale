const endpoint = 'https://cesmzunlwhftsjmfkoco.supabase.co/functions/v1/reindeer-rooms';

export function normalizeCode(code) {
  return code.toUpperCase().replace(/[\s-]/g,'');
}

export async function roomRequest(body, controller = new AbortController()) {
  const timeout = setTimeout(() => controller.abort(),7000);
  try {
    const response = await fetch(endpoint, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body),
      signal:controller.signal,
    });
    const result = await response.json();
    if (!response.ok && !(response.status === 409 && result.room)) {
      const error = new Error(result.error || 'Could not reach the room.');
      error.status = response.status;
      throw error;
    }
    return result;
  } finally { clearTimeout(timeout); }
}

export class LiveRoom {
  constructor(snapshot, hostKey, {draw, report, expired}) {
    this.snapshot = snapshot;
    this.hostKey = hostKey;
    this.draw = draw;
    this.report = report;
    this.expired = expired;
    this.closed = false;
    this.commandPending = false;
  }

  start() {
    this.draw(this.snapshot);
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    if (this.closed || this.commandPending || this.snapshot.phase === 'ended') return;
    const racing = ['running','countdown'].includes(this.snapshot.phase);
    this.timer = setTimeout(() => this.refresh(), document.hidden ? 4500 : racing ? 400 : 900);
  }

  accept(snapshot) {
    if (this.closed) return;
    if (snapshot.revision < this.snapshot.revision ||
        (snapshot.revision === this.snapshot.revision && snapshot.rolls.length < this.snapshot.rolls.length)) return;
    this.snapshot = snapshot;
    this.report('');
    this.draw(snapshot);
  }

  async refresh() {
    if (this.closed || this.commandPending || this.read) return;
    const pending = new AbortController();
    this.read = pending;
    try {
      const result = await roomRequest({action:'view',code:this.snapshot.code},pending);
      if (this.read === pending) this.accept(result.room);
    } catch (error) {
      if (this.read !== pending || this.closed) return;
      if (error.status === 404) this.expired();
      else this.report('Reconnecting to the room…');
    } finally {
      if (this.read === pending) this.read = null;
      this.schedule();
    }
  }

  async command(action) {
    if (this.closed || !this.hostKey || this.commandPending) return;
    this.commandPending = true;
    clearTimeout(this.timer);
    this.read?.abort();
    this.read = null;
    try {
      const {code,revision} = this.snapshot;
      const result = await roomRequest({action,code,revision,hostKey:this.hostKey});
      this.accept(result.room);
    } finally {
      this.commandPending = false;
      this.schedule();
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.read?.abort();
    this.read = null;
  }
}
