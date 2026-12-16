'use strict';
// Firestore（Admin SDK）の使っている範囲だけをメモリ上で再現する。
// 自動テストとブラウザ内デモ用。本番では使われない。
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const strip = (o) => { const r = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) r[k] = v; return r; };

function makeErr(code, msg) { const e = new Error(msg); e.code = code; return e; }

class Snap {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this._d = data; this.exists = data !== undefined; }
  data() { return clone(this._d); }
}
class QSnap {
  constructor(docs) { this.docs = docs; this.size = docs.length; this.empty = !docs.length; }
  forEach(fn) { this.docs.forEach(fn); }
}

function cmp(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return a < b ? -1 : 1;
}
function test(v, op, x) {
  switch (op) {
    case '==': return v === x || (x === null && v === undefined);
    case '!=': return v !== x;
    case '<': return v !== null && v !== undefined && v < x;
    case '<=': return v !== null && v !== undefined && v <= x;
    case '>': return v !== null && v !== undefined && v > x;
    case '>=': return v !== null && v !== undefined && v >= x;
    case 'in': return x.includes(v);
    default: throw new Error('unsupported op ' + op);
  }
}

class Query {
  constructor(store, col, filters = [], orders = [], lim = null) { Object.assign(this, { store, col, filters, orders, lim }); }
  where(f, op, v) { return new Query(this.store, this.col, [...this.filters, [f, op, v]], this.orders, this.lim); }
  orderBy(f, dir = 'asc') { return new Query(this.store, this.col, this.filters, [...this.orders, [f, dir]], this.lim); }
  limit(n) { return new Query(this.store, this.col, this.filters, this.orders, n); }
  _run() {
    const m = this.store._col(this.col);
    let rows = [...m.entries()].filter(([, d]) => this.filters.every(([f, op, v]) => test(d[f], op, v)));
    for (const [f, dir] of [...this.orders].reverse()) rows.sort((a, b) => cmp(a[1][f], b[1][f]) * (dir === 'desc' ? -1 : 1));
    if (this.lim != null) rows = rows.slice(0, this.lim);
    return rows.map(([id, d]) => new Snap(new DocRef(this.store, this.col, id), clone(d)));
  }
  async get() { return new QSnap(this._run()); }
  count() { return { get: async () => ({ data: () => ({ count: this._run().length }) }) }; }
}

class ColRef extends Query {
  constructor(store, col) { super(store, col); }
  doc(id) { return new DocRef(this.store, this.col, id === undefined ? this.store._autoId() : String(id)); }
  async add(data) { const r = this.doc(); await r.set(data); return r; }
}

class DocRef {
  constructor(store, col, id) { this.store = store; this.col = col; this.id = id; }
  _cur() { return this.store._col(this.col).get(this.id); }
  async get() { return new Snap(this, clone(this._cur())); }
  async set(data, opts) { this.store._write(() => this._set(data, opts)); }
  async update(data) { this.store._write(() => this._update(data)); }
  async create(data) { this.store._write(() => this._create(data)); }
  async delete() { this.store._write(() => this._delete()); }
  _set(data, opts) {
    const m = this.store._col(this.col);
    const cur = m.get(this.id) || {}; const d = strip(clone(data));
    for (const [k, v] of Object.entries(d)) if (v && typeof v === 'object' && '__inc' in v) d[k] = (Number(cur[k]) || 0) + v.__inc; // FieldValue.increment
    m.set(this.id, opts && opts.merge ? { ...cur, ...d } : d);
  }
  _update(data) {
    const m = this.store._col(this.col);
    if (!m.has(this.id)) throw makeErr(5, `NOT_FOUND: ${this.col}/${this.id}`);
    m.set(this.id, { ...m.get(this.id), ...strip(clone(data)) });
  }
  _create(data) {
    const m = this.store._col(this.col);
    if (m.has(this.id)) throw makeErr(6, `ALREADY_EXISTS: ${this.col}/${this.id}`);
    m.set(this.id, strip(clone(data)));
  }
  _delete() { this.store._col(this.col).delete(this.id); }
}

class MemStore {
  constructor({ onChange } = {}) { this.data = new Map(); this.onChange = onChange; this._lock = Promise.resolve(); this._n = 0; }
  _col(name) { if (!this.data.has(name)) this.data.set(name, new Map()); return this.data.get(name); }
  _autoId() { return Date.now().toString(36) + (this._n++).toString(36) + Math.random().toString(36).slice(2, 8); }
  _write(fn) { fn(); if (this.onChange) this.onChange(); }
  collection(name) { return new ColRef(this, name); }
  batch() {
    const ops = [];
    return {
      set: (r, d, o) => { ops.push(() => r._set(d, o)); }, update: (r, d) => { ops.push(() => r._update(d)); },
      delete: (r) => { ops.push(() => r._delete()); }, create: (r, d) => { ops.push(() => r._create(d)); },
      commit: async () => { this._write(() => ops.forEach((f) => f())); },
    };
  }
  // 直列化して実行（読み取り→書き込みを他の処理と混ぜない）
  runTransaction(fn) {
    const run = async () => {
      const ops = [];
      const t = {
        get: async (x) => (x instanceof DocRef ? x.get() : x.get()),
        set: (r, d, o) => { ops.push(() => r._set(d, o)); return t; },
        update: (r, d) => { ops.push(() => r._update(d)); return t; },
        create: (r, d) => { ops.push(() => r._create(d)); return t; },
        delete: (r) => { ops.push(() => r._delete()); return t; },
      };
      const result = await fn(t);
      // 全部成功した場合のみ反映（失敗したら何も書かない）
      const backup = new Map([...this.data].map(([k, v]) => [k, new Map([...v].map(([i, d]) => [i, clone(d)]))]));
      try { ops.forEach((f) => f()); } catch (e) { this.data = backup; throw e; }
      if (this.onChange) this.onChange();
      return result;
    };
    const p = this._lock.then(run, run);
    this._lock = p.catch(() => {});
    return p;
  }
  export() { const o = {}; for (const [c, m] of this.data) o[c] = Object.fromEntries(m); return o; }
  import(o) { this.data = new Map(Object.entries(o || {}).map(([c, docs]) => [c, new Map(Object.entries(docs))])); }
}

module.exports = { MemStore };
