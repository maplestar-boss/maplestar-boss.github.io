// 房號同步，透過公開的 MQTT 轉送站。誰都能送東西進來，收到的內容都要檢查。
(function (root) {
  "use strict";
  const { BOSSES, MISSED } = typeof module !== "undefined" ? require("./tracker.js") : root.BossTracker;

  const BROKER = "wss://broker.hivemq.com:8884/mqtt";
  const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ", CODE_LENGTH = 8;
  const MAX_PACKET = 4096, SILENCE = 45000;

  // 31 個字不能整除 256，超過的重抽，每個字機率才一樣
  function newCode() {
    let code = "";
    while (code.length < CODE_LENGTH) {
      const [b] = crypto.getRandomValues(new Uint8Array(1));
      if (b < 248) code += ALPHABET[b % 31];
    }
    return code;
  }

  function cleanCode(text) {
    const code = text.toUpperCase().replace(/[\s-]/g, "");
    return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
  }

  const isNumber = (v, high) => typeof v === "number" && v >= 0 && v <= high;

  // boss 是對方正在打的王，lead 是不是隊長，ahead 是語音要提早幾秒。同名招式在不同王的秒數不同，要照對方的王檢查
  function parse(text) {
    let data;
    try { data = JSON.parse(text); } catch { return null; }
    if (!data || typeof data !== "object" || typeof data.id !== "string") return null;
    const boss = BOSSES.find((b) => b.name === data.boss);
    if (!boss) return null;
    const given = data.ages && typeof data.ages === "object" ? data.ages : {}, ages = {};
    for (const s of boss.skills) if (isNumber(given[s.name], s.period + MISSED)) ages[s.name] = given[s.name];
    return { id: data.id.slice(0, 16), boss: boss.name, lead: data.lead === true, ages,
      ahead: isNumber(data.ahead, 30) ? data.ahead : null, hp: isNumber(data.hp, 100) ? data.hp : null };
  }

  const text = (s) => {
    const raw = new TextEncoder().encode(s);
    return [raw.length >> 8, raw.length & 255, ...raw];
  };

  function packet(kind, body = []) {
    const out = [kind];
    let size = body.length;
    do {
      const digit = size & 127;
      size >>= 7;
      out.push(digit | (size ? 128 : 0));
    } while (size);
    return new Uint8Array([...out, ...body]);
  }

  // 切出一個封包 {kind, body, rest}，還沒收完回 null
  function split(buffer) {
    let size = 0;
    for (let i = 1; i < 5; i++) {
      if (buffer.length <= i) return null;
      size |= (buffer[i] & 127) << (7 * (i - 1));
      if (size > MAX_PACKET) throw new Error("封包過大");
      if (!(buffer[i] & 128)) {
        const end = i + 1 + size;
        return buffer.length < end ? null
          : { kind: buffer[0], body: buffer.subarray(i + 1, end), rest: buffer.slice(end) };
      }
    }
    throw new Error("封包長度不合法");
  }

  // snapshot() 回傳 {boss, lead, ahead, ages, hp} 或 null。tick() 要由外面每秒呼叫，因為背景分頁的計時器會變慢
  class Room {
    constructor(code, { snapshot, onState, onStatus, broker = api.BROKER }) {
      this.id = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
      this.topic = `bossroom/v2/${code}`;
      Object.assign(this, { snapshot, onState, onStatus, broker });
      this.closed = false;
      this.delay = 1000;
      this.connect();
    }

    connect() {
      const socket = this.socket = new WebSocket(this.broker, "mqtt");
      socket.binaryType = "arraybuffer";
      let buffer = new Uint8Array(0);
      this.joined = false;
      this.heard = this.pinged = Date.now();
      socket.onopen = () => socket.send(packet(0x10, [...text("MQTT"), 4, 2, 0, 60, ...text(`boss-${this.id}`)]));
      socket.onmessage = (event) => {
        this.heard = Date.now();
        const joined = new Uint8Array(buffer.length + event.data.byteLength);
        joined.set(buffer);
        joined.set(new Uint8Array(event.data), buffer.length);
        buffer = joined;
        try {
          for (let found; (found = split(buffer));) {
            buffer = found.rest;
            this.handle(found.kind, found.body);
          }
        } catch { socket.close(); }
      };
      socket.onclose = () => {
        if (this.closed || socket !== this.socket) return;
        this.joined = false;
        this.retryAt = Date.now() + this.delay;
        this.delay = Math.min(this.delay * 2, 30000);
        this.onStatus(false);
      };
    }

    handle(kind, body) {
      if (kind === 0x20) {
        if (body[1] !== 0) throw new Error("轉送站拒絕連線");
        this.socket.send(packet(0x82, [0, 1, ...text(this.topic), 0]));
      } else if (kind === 0x90) {
        if (body[2] === 0x80) throw new Error("轉送站拒絕訂閱");
        this.joined = true;
        this.delay = 1000;
        this.onStatus(true);
      } else if (kind >> 4 === 3) {
        const skip = 2 + (body[0] << 8 | body[1]);
        const state = parse(new TextDecoder().decode(body.subarray(skip)));
        if (state && state.id !== this.id) this.onState(state);
      }
    }

    tick() {
      const now = Date.now();
      if (this.retryAt) {
        if (now >= this.retryAt) { this.retryAt = 0; this.connect(); }
        return;
      }
      if (now - this.heard > SILENCE) { this.heard = now; this.socket.close(); return; }
      if (!this.joined || this.socket.readyState !== 1) return;
      if (now - this.pinged > 20000) { this.pinged = now; this.socket.send(packet(0xC0)); }
      const state = this.snapshot();
      if (state) {
        this.socket.send(packet(0x30, [...text(this.topic),
          ...new TextEncoder().encode(JSON.stringify({ id: this.id, ...state }))]));
      }
    }

    close() { this.closed = true; this.socket.close(); }
  }

  const api = { BROKER, ALPHABET, newCode, cleanCode, parse, packet, split, Room };
  if (typeof module !== "undefined") module.exports = api;
  else root.BossRoom = api;
})(typeof self !== "undefined" ? self : this);
